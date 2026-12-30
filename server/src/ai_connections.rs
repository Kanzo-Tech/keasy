//! The models a workspace runs Ask and the assistant on: connections to
//! OpenAI-compatible endpoints, each with the models it serves and the key it
//! takes. An admin sets them; every member's calls go through the server, which
//! alone holds the keys. A connection is local (Ollama, LM Studio or vLLM on the
//! server's network) or a provider's; which it is the server finds out when it
//! reads them (`routes::ai_connections::place`), never stored, never declared.

use rusqlite::{Connection, OptionalExtension, params};
use secrecy::zeroize::Zeroizing;
use secrecy::{ExposeSecret, SecretString};

use crate::database::{DbError, DbResult};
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

const COLUMNS: &str =
    "id, name, base_url, api_key, models, updated_by, updated_by_name, updated_at";

fn read(row: &rusqlite::Row<'_>) -> rusqlite::Result<(AiConnection, Option<Vec<u8>>)> {
    let models: String = row.get(4)?;
    Ok((
        AiConnection {
            id: row.get(0)?,
            name: row.get(1)?,
            base_url: row.get(2)?,
            api_key: None,
            models: serde_json::from_str(&models).map_err(|e| {
                rusqlite::Error::FromSqlConversionFailure(
                    4,
                    rusqlite::types::Type::Text,
                    Box::new(e),
                )
            })?,
            updated_by: Actor {
                id: row.get(5)?,
                name: row.get(6)?,
            },
            updated_at: row.get(7)?,
        },
        row.get(3)?,
    ))
}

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

/// Every connection, in the order they were named.
pub fn list(conn: &Connection, key: &SecretKey) -> DbResult<Vec<AiConnection>> {
    let rows = conn
        .prepare(&format!(
            "SELECT {COLUMNS} FROM ai_connections ORDER BY name COLLATE NOCASE, id"
        ))?
        .query_map([], read)?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    rows.into_iter().map(|row| opened(row, key)).collect()
}

/// The connection `id`, or `None`.
pub fn get(conn: &Connection, key: &SecretKey, id: &str) -> DbResult<Option<AiConnection>> {
    conn.query_row(
        &format!("SELECT {COLUMNS} FROM ai_connections WHERE id = ?1"),
        [id],
        read,
    )
    .optional()?
    .map(|row| opened(row, key))
    .transpose()
}

/// Store the connection `id`, replacing what it held, key included.
pub fn put(
    conn: &Connection,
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
    let models = serde_json::to_string(new.models).expect("strings serialize");
    conn.execute(
        "INSERT INTO ai_connections (id, name, base_url, api_key, models, updated_by, updated_by_name, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT (id) DO UPDATE SET
             name = excluded.name,
             base_url = excluded.base_url,
             api_key = excluded.api_key,
             models = excluded.models,
             updated_by = excluded.updated_by,
             updated_by_name = excluded.updated_by_name,
             updated_at = excluded.updated_at",
        params![
            id,
            new.name,
            new.base_url,
            sealed,
            models,
            by.id,
            by.name,
            crate::domain::now_iso8601()
        ],
    )?;
    Ok(())
}

/// Remove the connection `id`, key and all. Whether there was one.
pub fn delete(conn: &Connection, id: &str) -> DbResult<bool> {
    Ok(conn.execute("DELETE FROM ai_connections WHERE id = ?1", [id])? > 0)
}

/// The rows of each query a model reads, whichever model it is.
pub fn rows(conn: &Connection) -> DbResult<u32> {
    Ok(conn
        .query_row("SELECT query_rows FROM ai_shared WHERE id = 1", [], |r| {
            r.get(0)
        })
        .optional()?
        .unwrap_or(ROWS))
}

pub fn set_rows(conn: &Connection, rows: u32) -> DbResult<()> {
    conn.execute(
        "INSERT INTO ai_shared (id, query_rows) VALUES (1, ?1)
         ON CONFLICT (id) DO UPDATE SET query_rows = excluded.query_rows",
        params![rows],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn conn() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        crate::database::apply_schema(&conn).unwrap();
        conn
    }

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

    #[test]
    fn a_workspace_starts_with_no_connection_and_the_default_rows() {
        let conn = conn();
        assert!(list(&conn, &SecretKey::for_tests()).unwrap().is_empty());
        assert_eq!(rows(&conn).unwrap(), ROWS);
    }

    #[test]
    fn the_key_is_stored_sealed_and_opens_whole() {
        let (conn, key) = (conn(), SecretKey::for_tests());
        let secret = SecretString::from("sk-test-123");
        let models = vec!["gpt-4o-mini".to_string()];
        put(
            &conn,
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
        .unwrap();

        let stored: Vec<u8> = conn
            .query_row("SELECT api_key FROM ai_connections", [], |r| r.get(0))
            .unwrap();
        assert!(!String::from_utf8_lossy(&stored).contains("sk-test-123"));

        let c = get(&conn, &key, "c-1").unwrap().unwrap();
        assert_eq!(c.api_key.unwrap().expose_secret(), "sk-test-123");
        assert_eq!(c.models, models);
        assert_eq!(c.updated_by, ana());
    }

    #[test]
    fn connections_are_listed_by_name_and_each_is_replaced_or_removed_alone() {
        let (conn, key) = (conn(), SecretKey::for_tests());
        let m = vec!["m".to_string()];
        put(
            &conn,
            &key,
            "b",
            &new("ollama", "http://ollama:11434/v1", None, &m),
            &ana(),
        )
        .unwrap();
        put(
            &conn,
            &key,
            "a",
            &new("Anthropic", "https://api.anthropic.com/v1", None, &m),
            &ana(),
        )
        .unwrap();
        let names: Vec<String> = list(&conn, &key)
            .unwrap()
            .into_iter()
            .map(|c| c.name)
            .collect();
        assert_eq!(names, ["Anthropic", "ollama"]);

        put(
            &conn,
            &key,
            "b",
            &new("Ollama", "http://ollama:11434/v1", None, &m),
            &ana(),
        )
        .unwrap();
        assert_eq!(get(&conn, &key, "b").unwrap().unwrap().name, "Ollama");
        assert!(delete(&conn, "a").unwrap());
        assert!(!delete(&conn, "a").unwrap());
        assert_eq!(list(&conn, &key).unwrap().len(), 1);
    }

    #[test]
    fn a_key_moved_to_another_connection_does_not_open() {
        let (conn, key) = (conn(), SecretKey::for_tests());
        let secret = SecretString::from("sk-1");
        let m = vec!["m".to_string()];
        put(
            &conn,
            &key,
            "a",
            &new("A", "https://a/v1", Some(&secret), &m),
            &ana(),
        )
        .unwrap();
        put(
            &conn,
            &key,
            "b",
            &new("B", "https://b/v1", None, &m),
            &ana(),
        )
        .unwrap();
        conn.execute_batch("UPDATE ai_connections SET api_key = (SELECT api_key FROM ai_connections WHERE id = 'a') WHERE id = 'b'")
            .unwrap();
        assert!(get(&conn, &key, "b").is_err());
        let other = SecretKey::from_base64("AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=").unwrap();
        assert!(get(&conn, &other, "a").is_err());
    }

    #[test]
    fn the_rows_are_the_workspaces_whichever_model() {
        let conn = conn();
        set_rows(&conn, 40).unwrap();
        assert_eq!(rows(&conn).unwrap(), 40);
    }
}
