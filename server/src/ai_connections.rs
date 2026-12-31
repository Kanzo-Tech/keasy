//! The models a workspace runs Ask and the assistant on: connections to
//! OpenAI-compatible endpoints, each with the models it serves and the key it
//! takes. An owner sets them; every member's calls go through the server, which
//! alone opens the keys. A key is kept sealed by the platform's secrets service
//! under the workspace's own Transit key (`secrets`), as the ciphertext it
//! answers; this module stores and reads that ciphertext and never a key. A connection is local (Ollama, LM Studio or vLLM on the
//! server's network) or a provider's; which it is the server finds out when it
//! reads them (`routes::ai_connections::place`), never stored, never declared.
//!
//! A person may keep connections of their own, when the workspace's Owner lets
//! them (`personal_ai`): the same rows, in `personal_ai_connections`, seen by
//! that person alone and sealed under their own Transit key. [`Scope`] is which
//! of the two a call reads and writes, and the proof that the caller may.

use secrecy::SecretString;
use sqlx::Row;
use sqlx::postgres::PgRow;

use crate::authentication::permission::Authorized;
use crate::authentication::role::{Caller, Role};
use crate::database::{DbResult, Tx};
use crate::domain::Actor;
use crate::error::Refusal;
use crate::secrets::{KeyName, Secrets, SecretsError};

/// The rows of each query the model reads when an admin has set none: a
/// breakdown by year, country or category arrives whole, a long list cut.
pub const ROWS: u32 = 100;

/// The most an admin may set: as many as a query reads in the page at all.
pub const ROWS_MAX: u32 = 1000;

/// One connection, its key sealed.
pub struct AiConnection {
    pub id: String,
    /// What the admin calls it: *Ollama*, *Anthropic*.
    pub name: String,
    /// The root of the OpenAI-compatible API, without a trailing `/`.
    pub base_url: String,
    /// The key, sealed under the workspace's Transit key (`vault:v1:…`);
    /// `None` for an endpoint that takes no key.
    pub sealed_key: Option<String>,
    /// The models offered, as the provider names them.
    pub models: Vec<String>,
    pub updated_by: Actor,
    pub updated_at: String,
}

impl AiConnection {
    /// The key, opened by the secrets service under `under` (its scope's
    /// [`Scope::key`]): what a call to the provider carries, and nothing else
    /// ever holds.
    pub async fn key(
        &self,
        secrets: &Secrets,
        under: &KeyName,
    ) -> Result<Option<SecretString>, SecretsError> {
        match &self.sealed_key {
            Some(sealed) => Ok(Some(secrets.open(under, sealed).await?)),
            None => Ok(None),
        }
    }
}

/// What an owner stores: everything but who and when, the key already sealed.
pub struct NewAiConnection<'a> {
    pub name: &'a str,
    pub base_url: &'a str,
    pub sealed_key: Option<&'a str>,
    pub models: &'a [String],
}

/// Whose connections a call reads and writes: where they are kept, and the
/// Transit key their keys are sealed under.
pub trait Scope {
    const TABLE: &'static str;
    /// The table's key, as `ON CONFLICT` names it.
    const CONFLICT: &'static str;
    /// The key `caller`'s connections of this scope are sealed under.
    fn key(caller: &Caller) -> KeyName;
}

/// The workspace's models, and the proof that an Owner is changing them.
pub struct Models;

impl Scope for Models {
    const TABLE: &'static str = "ai_connections";
    const CONFLICT: &'static str = "workspace_id, id";
    fn key(caller: &Caller) -> KeyName {
        KeyName::workspace(caller.workspace.id)
    }
}

impl Authorized<Models> {
    /// Only an Owner connects, changes or removes a model.
    pub fn of(caller: &Caller) -> Result<Self, Refusal> {
        caller.require(Role::Owner)?;
        Ok(Authorized::new(Models))
    }
}

/// The caller's own models, and the proof that they may keep some here.
pub struct MyModels;

impl Scope for MyModels {
    const TABLE: &'static str = "personal_ai_connections";
    const CONFLICT: &'static str = "workspace_id, sub, id";
    fn key(caller: &Caller) -> KeyName {
        KeyName::person(&caller.user_id)
    }
}

impl Authorized<MyModels> {
    /// A member keeps models of their own where the Owner turned personal
    /// models on; a guest never does.
    pub fn of(caller: &Caller) -> Result<Self, Refusal> {
        caller.require(Role::Member)?;
        if !caller.settings.personal_ai {
            return Err(Refusal::forbidden(
                "This workspace's Owner has not turned on personal models",
            ));
        }
        Ok(Authorized::new(MyModels))
    }
}

const COLUMNS: &str =
    "id, name, base_url, api_key, models, updated_by, updated_by_name, updated_at";

fn read(row: &PgRow) -> sqlx::Result<AiConnection> {
    Ok(AiConnection {
        id: row.try_get("id")?,
        name: row.try_get("name")?,
        base_url: row.try_get("base_url")?,
        sealed_key: row.try_get("api_key")?,
        models: crate::database::json_column(row, "models")?,
        updated_by: Actor {
            id: row.try_get("updated_by")?,
            name: row.try_get("updated_by_name")?,
        },
        updated_at: row.try_get("updated_at")?,
    })
}

/// Every connection of scope `S`, by name.
pub async fn list<S: Scope>(tx: &mut Tx) -> DbResult<Vec<AiConnection>> {
    Ok(sqlx::query(&format!(
        "SELECT {COLUMNS} FROM {} ORDER BY lower(name), id",
        S::TABLE
    ))
    .try_map(|r: PgRow| read(&r))
    .fetch_all(&mut **tx)
    .await?)
}

/// The connection `id` of scope `S`.
pub async fn get<S: Scope>(tx: &mut Tx, id: &str) -> DbResult<Option<AiConnection>> {
    Ok(
        sqlx::query(&format!("SELECT {COLUMNS} FROM {} WHERE id = $1", S::TABLE))
            .bind(id)
            .try_map(|r: PgRow| read(&r))
            .fetch_optional(&mut **tx)
            .await?,
    )
}

/// Store connection `id` as `new` says, creating or replacing it.
pub async fn put<S: Scope>(
    tx: &mut Tx,
    _: &Authorized<S>,
    id: &str,
    new: &NewAiConnection<'_>,
    by: &Actor,
) -> DbResult<()> {
    sqlx::query(&format!(
        "INSERT INTO {} (id, name, base_url, api_key, models, updated_by, updated_by_name, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT ({}) DO UPDATE SET
             name = excluded.name,
             base_url = excluded.base_url,
             api_key = excluded.api_key,
             models = excluded.models,
             updated_by = excluded.updated_by,
             updated_by_name = excluded.updated_by_name,
             updated_at = excluded.updated_at",
        S::TABLE,
        S::CONFLICT
    ))
    .bind(id)
    .bind(new.name)
    .bind(new.base_url)
    .bind(new.sealed_key)
    .bind(serde_json::to_value(new.models)?)
    .bind(&by.id)
    .bind(&by.name)
    .bind(crate::domain::now_iso8601())
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// Remove connection `id`; whether there was one.
pub async fn delete<S: Scope>(tx: &mut Tx, _: &Authorized<S>, id: &str) -> DbResult<bool> {
    Ok(
        sqlx::query(&format!("DELETE FROM {} WHERE id = $1", S::TABLE))
            .bind(id)
            .execute(&mut **tx)
            .await?
            .rows_affected()
            > 0,
    )
}

/// How many rows a model reads of each query: the workspace's, or [`ROWS`].
pub async fn rows(tx: &mut Tx) -> DbResult<u32> {
    let rows: Option<i32> = sqlx::query_scalar("SELECT query_rows FROM ai_shared")
        .fetch_optional(&mut **tx)
        .await?;
    Ok(rows.map_or(ROWS, |r| r as u32))
}

pub async fn set_rows(tx: &mut Tx, _: &Authorized<Models>, rows: u32) -> DbResult<()> {
    sqlx::query(
        "INSERT INTO ai_shared (query_rows) VALUES ($1)
         ON CONFLICT (workspace_id) DO UPDATE SET query_rows = excluded.query_rows",
    )
    .bind(rows as i32)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::scratch;

    fn ana() -> Actor {
        Actor {
            id: "u-1".into(),
            name: "Ana Duarte".into(),
        }
    }

    fn new<'a>(
        name: &'a str,
        base_url: &'a str,
        sealed_key: Option<&'a str>,
        models: &'a [String],
    ) -> NewAiConnection<'a> {
        NewAiConnection {
            name,
            base_url,
            sealed_key,
            models,
        }
    }

    async fn tx() -> Tx {
        let db = scratch::open().await;
        let acme = scratch::workspace(&db, "acme").await;
        scratch::tx(&db, acme, "u-1").await
    }

    fn owner() -> Authorized<Models> {
        Authorized::new(Models)
    }

    #[tokio::test]
    async fn a_workspace_starts_with_no_connection_and_the_default_rows() {
        let mut tx = tx().await;
        assert!(list::<Models>(&mut tx).await.unwrap().is_empty());
        assert_eq!(rows(&mut tx).await.unwrap(), ROWS);
    }

    /// The row keeps the ciphertext the secrets service answered, and opens it
    /// there, under the workspace's key alone.
    #[tokio::test]
    async fn the_key_is_kept_sealed_and_opens_under_the_workspaces_key() {
        let mut tx = tx().await;
        let secrets = crate::secrets::fake::secrets().await;
        let acme = uuid::Uuid::from_u128(7);
        let sealed = secrets
            .seal(
                &KeyName::workspace(acme),
                &SecretString::from("sk-test-123"),
            )
            .await
            .unwrap();
        let models = vec!["gpt-4o-mini".to_string()];
        put(
            &mut tx,
            &owner(),
            "c-1",
            &new(
                "OpenAI",
                "https://api.openai.com/v1",
                Some(&sealed),
                &models,
            ),
            &ana(),
        )
        .await
        .unwrap();

        let c = get::<Models>(&mut tx, "c-1").await.unwrap().unwrap();
        assert_eq!(c.sealed_key.as_deref(), Some(sealed.as_str()));
        assert_eq!(c.models, models);
        assert_eq!(c.updated_by, ana());
        use secrecy::ExposeSecret;
        let key = c
            .key(&secrets, &KeyName::workspace(acme))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(key.expose_secret(), "sk-test-123");
        assert!(
            c.key(&secrets, &KeyName::workspace(uuid::Uuid::from_u128(8)))
                .await
                .is_err()
        );
    }

    /// Only ciphertext goes in the column: a key written as plaintext, by a
    /// slip anywhere, is refused by the database itself.
    #[tokio::test]
    async fn the_column_refuses_a_key_that_is_not_sealed() {
        let mut tx = tx().await;
        let m = vec!["m".to_string()];
        assert!(
            put(
                &mut tx,
                &owner(),
                "a",
                &new("A", "https://a/v1", Some("sk-plain"), &m),
                &ana(),
            )
            .await
            .is_err()
        );
    }

    #[tokio::test]
    async fn connections_are_listed_by_name_and_each_is_replaced_or_removed_alone() {
        let mut tx = tx().await;
        let m = vec!["m".to_string()];
        put(
            &mut tx,
            &owner(),
            "b",
            &new("ollama", "http://ollama:11434/v1", None, &m),
            &ana(),
        )
        .await
        .unwrap();
        put(
            &mut tx,
            &owner(),
            "a",
            &new("Anthropic", "https://api.anthropic.com/v1", None, &m),
            &ana(),
        )
        .await
        .unwrap();
        let names: Vec<String> = list::<Models>(&mut tx)
            .await
            .unwrap()
            .into_iter()
            .map(|c| c.name)
            .collect();
        assert_eq!(names, ["Anthropic", "ollama"]);

        put(
            &mut tx,
            &owner(),
            "b",
            &new("Ollama", "http://ollama:11434/v1", None, &m),
            &ana(),
        )
        .await
        .unwrap();
        assert_eq!(
            get::<Models>(&mut tx, "b").await.unwrap().unwrap().name,
            "Ollama"
        );
        assert!(delete(&mut tx, &owner(), "a").await.unwrap());
        assert!(!delete(&mut tx, &owner(), "a").await.unwrap());
        assert_eq!(list::<Models>(&mut tx).await.unwrap().len(), 1);
    }

    #[tokio::test]
    async fn the_rows_are_the_workspaces_whichever_model() {
        let mut tx = tx().await;
        set_rows(&mut tx, &owner(), 40).await.unwrap();
        assert_eq!(rows(&mut tx).await.unwrap(), 40);
    }

    /// A person's connections are theirs alone: another member of the same
    /// workspace sees none of them, and the workspace's list holds none.
    #[tokio::test]
    async fn a_persons_connections_are_seen_by_that_person_alone() {
        let db = scratch::open().await;
        let acme = scratch::workspace(&db, "acme").await;
        let m = vec!["m".to_string()];
        let mut tx = scratch::tx(&db, acme, "u-1").await;
        put(
            &mut tx,
            &Authorized::new(MyModels),
            "mine",
            &new("My Claude", "https://api.anthropic.com/v1", None, &m),
            &ana(),
        )
        .await
        .unwrap();
        assert_eq!(list::<MyModels>(&mut tx).await.unwrap().len(), 1);
        assert!(list::<Models>(&mut tx).await.unwrap().is_empty());
        tx.commit().await.unwrap();

        let mut tx = scratch::tx(&db, acme, "u-2").await;
        assert!(list::<MyModels>(&mut tx).await.unwrap().is_empty());
        assert!(get::<MyModels>(&mut tx, "mine").await.unwrap().is_none());
        assert!(
            !delete(&mut tx, &Authorized::new(MyModels), "mine")
                .await
                .unwrap()
        );
    }
}
