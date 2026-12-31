//! The `conversations` table: the assistant's conversations, their messages
//! stored opaque and replaced whole.
//!
//! A conversation is the record of how a graph was written. Once a graph is
//! built from it, it is that graph's record and no longer changes: saving a
//! built conversation writes nothing.

use sqlx::Row;
use sqlx::postgres::PgRow;

use crate::authentication::permission::{Authorized, Kind};
use crate::database::{DbResult, Tx, json_column, owner_columns, provenance_columns};
use crate::domain::{Actor, Conversation, now_iso8601};

const SELECT: &str = "SELECT id, messages, owner, owner_name, created_by, created_by_name,
                             created_at, updated_by, updated_by_name, updated_at,
                             EXISTS (SELECT 1 FROM graphs WHERE graphs.conversation = conversations.id)
                                 AS built
                      FROM conversations";

fn row_to_conversation(row: &PgRow) -> sqlx::Result<Conversation> {
    Ok(Conversation {
        id: row.try_get("id")?,
        messages: json_column(row, "messages")?,
        built: row.try_get("built")?,
        owner: owner_columns(row)?,
        provenance: provenance_columns(row)?,
    })
}

/// What a save writes over: a new conversation, or one its caller manages.
pub enum Over<'a> {
    New(&'a Authorized<Kind>),
    Stored(Authorized<&'a Conversation>),
}

/// Store `messages` as conversation `id`: created by `by`, or replacing what it
/// held. `None` when a graph was built from it, and nothing is written.
pub async fn save(
    tx: &mut Tx,
    _: Over<'_>,
    id: &str,
    messages: &[serde_json::Value],
    by: &Actor,
) -> DbResult<Option<Conversation>> {
    let owner = by.as_owner();
    let written = sqlx::query(
        "INSERT INTO conversations (id, messages, owner, owner_name, created_by, created_by_name,
                                    created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (workspace_id, id) DO UPDATE SET messages = excluded.messages,
                                        updated_by = excluded.created_by,
                                        updated_by_name = excluded.created_by_name,
                                        updated_at = excluded.created_at
         WHERE NOT EXISTS (SELECT 1 FROM graphs WHERE graphs.conversation = $1)",
    )
    .bind(id)
    .bind(serde_json::to_value(messages)?)
    .bind(&owner.id)
    .bind(&owner.name)
    .bind(&by.id)
    .bind(&by.name)
    .bind(now_iso8601())
    .execute(&mut **tx)
    .await?
    .rows_affected();
    if written == 0 {
        return Ok(None);
    }
    get(tx, id).await
}

pub async fn get(tx: &mut Tx, id: &str) -> DbResult<Option<Conversation>> {
    Ok(sqlx::query(&format!("{SELECT} WHERE id = $1"))
        .bind(id)
        .try_map(|r: PgRow| row_to_conversation(&r))
        .fetch_optional(&mut **tx)
        .await?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::scratch;
    use crate::domain::Graph;
    use serde_json::json;

    fn ana() -> Actor {
        Actor {
            id: "u-1".into(),
            name: "Ana Duarte".into(),
        }
    }

    #[tokio::test]
    async fn a_conversation_is_its_last_save_until_a_graph_is_built_from_it() {
        let db = scratch::open().await;
        let acme = scratch::workspace(&db, "acme").await;
        let mut tx = scratch::tx(&db, acme, "u-1").await;
        crate::external_locations::persistence::tests::seed_managed(&mut tx, "sink").await;
        let new = Authorized::new(Kind::Conversation);
        let id = "0b0e7c1e-6c4f-4d0a-9d55-3f1d2c4b5a69";
        let started = save(
            &mut tx,
            Over::New(&new),
            id,
            &[json!({ "id": "m1", "role": "assistant" })],
            &ana(),
        )
        .await
        .unwrap()
        .unwrap();
        assert_eq!(started.id, id);
        assert!(!started.built);
        assert_eq!(started.owner, ana());
        assert_eq!(started.provenance.updated_by, None);

        let messages = [json!({ "id": "m1" }), json!({ "id": "m2", "parts": [] })];
        let saved = save(&mut tx, Over::New(&new), id, &messages, &ana())
            .await
            .unwrap()
            .unwrap();
        assert_eq!(saved.messages, messages);
        assert_eq!(saved.provenance.updated_by, Some(ana()));

        let graph = Graph {
            conversation: Some(id.into()),
            ..Graph::new(
                None,
                ("sink".into(), String::new()),
                None,
                crate::domain::Recipe::Program("x".into()),
                ana(),
            )
        };
        crate::graphs::persistence::insert(&mut tx, &Authorized::new(Kind::Graph), &graph)
            .await
            .unwrap();
        assert!(get(&mut tx, id).await.unwrap().unwrap().built);
        assert!(
            save(&mut tx, Over::New(&new), id, &[], &ana())
                .await
                .unwrap()
                .is_none(),
            "a built conversation is its graph's record"
        );
        assert_eq!(get(&mut tx, id).await.unwrap().unwrap().messages, messages);
    }

    /// Messages are a JSON array, or nothing is stored.
    #[tokio::test]
    async fn a_conversation_holds_an_array_of_messages() {
        let db = scratch::open().await;
        let acme = scratch::workspace(&db, "acme").await;
        let mut tx = scratch::tx(&db, acme, "u-1").await;
        let stored = sqlx::query(
            "INSERT INTO conversations (id, messages, owner, owner_name, created_by, created_by_name, created_at)
             VALUES ('c', '{}', 'u-1', 'Ana', 'u-1', 'Ana', 't')",
        )
        .execute(&mut *tx)
        .await;
        assert!(stored.is_err());
    }
}
