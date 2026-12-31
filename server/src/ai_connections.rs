//! The models a workspace runs Ask and the assistant on: connections to
//! OpenAI-compatible endpoints, each with the models it serves and the key it
//! takes. An admin sets them; every member's calls go through the server, which
//! alone holds the keys. A connection is local (Ollama, LM Studio or vLLM on the
//! server's network) or a provider's; which it is the server finds out when it
//! reads them (`routes::ai_connections::place`), never stored, never declared.

use secrecy::zeroize::Zeroizing;
use secrecy::{ExposeSecret, SecretString};
use sqlx::Row;
use sqlx::postgres::PgRow;

use crate::authentication::permission::Authorized;
use crate::database::{DbError, DbResult, Tx};
use crate::domain::Actor;
use crate::sealing::{self, SecretKey};

/// The rows of each query the model reads when an admin has set none: a
/// breakdown by year, country or category arrives whole, a long list cut.
pub const ROWS: u32 = 100;

/// The most an admin may set: as many as a query reads in the page at all.
pub const ROWS_MAX: u32 = 1000;

/// What a connection's key is sealed to: its own id, so a key copied into
/// another row does not open.
fn aad(id: &str) -> String {
    format!("ai-connection:{id}")
}

/// One connection, its key open: the server's alone.
pub struct AiConnection {
    pub id: String,
    /// What the admin calls it: *Ollama*, *Anthropic*.
    pub name: String,
    /// The root of the OpenAI-compatible API, without a trailing `/`.
    pub base_url: String,
    /// `None` for an endpoint that takes no key.
    pub api_key: Option<SecretString>,
    /// The models offered, as the provider names them.
    pub models: Vec<String>,
    pub updated_by: Actor,
    pub updated_at: String,
}

/// What an admin stores: everything but who and when.
pub struct NewAiConnection<'a> {
    pub name: &'a str,
    pub base_url: &'a str,
    pub api_key: Option<&'a SecretString>,
    pub models: &'a [String],
}

/// Proof that an Owner is changing the workspace's models.
pub struct Models;

impl Authorized<Models> {
    /// Only an Owner connects, changes or removes a model.
    pub fn of(caller: &crate::authentication::role::Caller) -> Result<Self, crate::error::Refusal> {
        caller.require(crate::authentication::role::Role::Owner)?;
        Ok(Authorized::new(Models))
    }
}

const COLUMNS: &str =
    "id, name, base_url, api_key, models, updated_by, updated_by_name, updated_at";

fn read(row: &PgRow) -> sqlx::Result<(AiConnection, Option<Vec<u8>>)> {
    Ok((
        AiConnection {
            id: row.try_get("id")?,
            name: row.try_get("name")?,
            base_url: row.try_get("base_url")?,
            api_key: None,
            models: crate::database::json_column(row, "models")?,
            updated_by: Actor {
                id: row.try_get("updated_by")?,
                name: row.try_get("updated_by_name")?,
            },
            updated_at: row.try_get("updated_at")?,
        },
        row.try_get("api_key")?,
    ))
}

/// The connection with its key opened, or the failure to open it.
fn opened(
    (mut connection, sealed): (AiConnection, Option<Vec<u8>>),
    key: &SecretKey,
) -> DbResult<AiConnection> {
    connection.api_key = sealed
        .map(|blob| {
            let plain = Zeroizing::new(
                sealing::open(&blob, &aad(&connection.id), key).map_err(DbError::Secret)?,
            );
            let text = String::from_utf8(plain.to_vec())
                .map_err(|_| DbError::Secret("the sealed key is not text".into()))?;
            Ok::<_, DbError>(SecretString::from(text))
        })
        .transpose()?;
    Ok(connection)
}

/// Every connection, by name, each key opened.
pub async fn list(tx: &mut Tx, key: &SecretKey) -> DbResult<Vec<AiConnection>> {
    let rows = sqlx::query(&format!(
        "SELECT {COLUMNS} FROM ai_connections ORDER BY lower(name), id"
    ))
    .try_map(|r: PgRow| read(&r))
    .fetch_all(&mut **tx)
    .await?;
    rows.into_iter().map(|row| opened(row, key)).collect()
}

/// The connection `id`, its key opened.
pub async fn get(tx: &mut Tx, key: &SecretKey, id: &str) -> DbResult<Option<AiConnection>> {
    sqlx::query(&format!(
        "SELECT {COLUMNS} FROM ai_connections WHERE id = $1"
    ))
    .bind(id)
    .try_map(|r: PgRow| read(&r))
    .fetch_optional(&mut **tx)
    .await?
    .map(|row| opened(row, key))
    .transpose()
}

/// Store connection `id` as `new` says, creating or replacing it; its key sealed.
pub async fn put(
    tx: &mut Tx,
    _: &Authorized<Models>,
    key: &SecretKey,
    id: &str,
    new: &NewAiConnection<'_>,
    by: &Actor,
) -> DbResult<()> {
    let sealed = new
        .api_key
        .map(|k| {
            sealing::seal(k.expose_secret().as_bytes(), &aad(id), key).map_err(DbError::Secret)
        })
        .transpose()?;
    sqlx::query(
        "INSERT INTO ai_connections (id, name, base_url, api_key, models, updated_by, updated_by_name, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (workspace_id, id) DO UPDATE SET
             name = excluded.name,
             base_url = excluded.base_url,
             api_key = excluded.api_key,
             models = excluded.models,
             updated_by = excluded.updated_by,
             updated_by_name = excluded.updated_by_name,
             updated_at = excluded.updated_at",
    )
    .bind(id)
    .bind(new.name)
    .bind(new.base_url)
    .bind(sealed)
    .bind(serde_json::to_value(new.models)?)
    .bind(&by.id)
    .bind(&by.name)
    .bind(crate::domain::now_iso8601())
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// Remove connection `id`; whether there was one.
pub async fn delete(tx: &mut Tx, _: &Authorized<Models>, id: &str) -> DbResult<bool> {
    Ok(sqlx::query("DELETE FROM ai_connections WHERE id = $1")
        .bind(id)
        .execute(&mut **tx)
        .await?
        .rows_affected()
        > 0)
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
        api_key: Option<&'a SecretString>,
        models: &'a [String],
    ) -> NewAiConnection<'a> {
        NewAiConnection {
            name,
            base_url,
            api_key,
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
        assert!(
            list(&mut tx, &SecretKey::for_tests())
                .await
                .unwrap()
                .is_empty()
        );
        assert_eq!(rows(&mut tx).await.unwrap(), ROWS);
    }

    #[tokio::test]
    async fn the_key_is_stored_sealed_and_opens_whole() {
        let (mut tx, key) = (tx().await, SecretKey::for_tests());
        let secret = SecretString::from("sk-test-123");
        let models = vec!["gpt-4o-mini".to_string()];
        put(
            &mut tx,
            &owner(),
            &key,
            "c-1",
            &new(
                "OpenAI",
                "https://api.openai.com/v1",
                Some(&secret),
                &models,
            ),
            &ana(),
        )
        .await
        .unwrap();

        let stored: Vec<u8> = sqlx::query_scalar("SELECT api_key FROM ai_connections")
            .fetch_one(&mut *tx)
            .await
            .unwrap();
        assert!(!String::from_utf8_lossy(&stored).contains("sk-test-123"));

        let c = get(&mut tx, &key, "c-1").await.unwrap().unwrap();
        assert_eq!(c.api_key.unwrap().expose_secret(), "sk-test-123");
        assert_eq!(c.models, models);
        assert_eq!(c.updated_by, ana());
    }

    #[tokio::test]
    async fn connections_are_listed_by_name_and_each_is_replaced_or_removed_alone() {
        let (mut tx, key) = (tx().await, SecretKey::for_tests());
        let m = vec!["m".to_string()];
        put(
            &mut tx,
            &owner(),
            &key,
            "b",
            &new("ollama", "http://ollama:11434/v1", None, &m),
            &ana(),
        )
        .await
        .unwrap();
        put(
            &mut tx,
            &owner(),
            &key,
            "a",
            &new("Anthropic", "https://api.anthropic.com/v1", None, &m),
            &ana(),
        )
        .await
        .unwrap();
        let names: Vec<String> = list(&mut tx, &key)
            .await
            .unwrap()
            .into_iter()
            .map(|c| c.name)
            .collect();
        assert_eq!(names, ["Anthropic", "ollama"]);

        put(
            &mut tx,
            &owner(),
            &key,
            "b",
            &new("Ollama", "http://ollama:11434/v1", None, &m),
            &ana(),
        )
        .await
        .unwrap();
        assert_eq!(
            get(&mut tx, &key, "b").await.unwrap().unwrap().name,
            "Ollama"
        );
        assert!(delete(&mut tx, &owner(), "a").await.unwrap());
        assert!(!delete(&mut tx, &owner(), "a").await.unwrap());
        assert_eq!(list(&mut tx, &key).await.unwrap().len(), 1);
    }

    #[tokio::test]
    async fn a_key_moved_to_another_connection_does_not_open() {
        let (mut tx, key) = (tx().await, SecretKey::for_tests());
        let secret = SecretString::from("sk-1");
        let m = vec!["m".to_string()];
        put(
            &mut tx,
            &owner(),
            &key,
            "a",
            &new("A", "https://a/v1", Some(&secret), &m),
            &ana(),
        )
        .await
        .unwrap();
        put(
            &mut tx,
            &owner(),
            &key,
            "b",
            &new("B", "https://b/v1", None, &m),
            &ana(),
        )
        .await
        .unwrap();
        sqlx::query("UPDATE ai_connections SET api_key = (SELECT api_key FROM ai_connections WHERE id = 'a') WHERE id = 'b'")
            .execute(&mut *tx)
            .await
            .unwrap();
        assert!(get(&mut tx, &key, "b").await.is_err());
        let other = SecretKey::from_base64("AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=").unwrap();
        assert!(get(&mut tx, &other, "a").await.is_err());
    }

    #[tokio::test]
    async fn the_rows_are_the_workspaces_whichever_model() {
        let mut tx = tx().await;
        set_rows(&mut tx, &owner(), 40).await.unwrap();
        assert_eq!(rows(&mut tx).await.unwrap(), 40);
    }
}
