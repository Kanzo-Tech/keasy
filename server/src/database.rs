//! The instance database: one SQLite file, one writer and a few readers, and
//! its schema — one statement list.
//!
//! A fresh database gets the schema. An existing one must already hold exactly
//! what the schema creates, or the server refuses to start and says to delete
//! the data volume. There are no migrations: a schema change is a database
//! dropped and created again (`docs/design/permissions.md`, *The schema*).

use std::path::Path;
use std::str::FromStr;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};

use rusqlite::Connection;
use serde::de::DeserializeOwned;
use tokio::sync::{Mutex, MutexGuard};

use crate::domain::{Actor, Provenance};
use crate::error::{Refusal, ServerCode};
use crate::sealing::SecretKey;

const READ_POOL_SIZE: usize = 4;

/// What reading or writing the instance database can fail with.
#[derive(Debug, thiserror::Error)]
pub enum DbError {
    /// The caller asked for something the data does not allow (a connection
    /// that does not exist).
    #[error("{0}")]
    Invalid(String),
    /// A second row of that name, or a second sink.
    #[error("{0}")]
    AlreadyExists(String),
    /// A second graph that is not a draft writing to one folder of the sink.
    #[error("{0}")]
    FolderTaken(String),
    /// Still referenced by `dependents`.
    #[error("{message}")]
    InUse {
        message: String,
        dependents: Vec<String>,
    },
    #[error("database: {0}")]
    Sql(#[from] rusqlite::Error),
    #[error("stored JSON: {0}")]
    Json(#[from] serde_json::Error),
    /// A sealed value that does not open: the AI model's key under another key.
    #[error("stored secret: {0}")]
    Secret(String),
}

pub type DbResult<T> = Result<T, DbError>;

impl From<DbError> for Refusal {
    fn from(e: DbError) -> Self {
        match e {
            DbError::Invalid(message) => Refusal::invalid(message),
            DbError::AlreadyExists(message) => {
                Refusal::new(ServerCode::ResourceAlreadyExists, message)
            }
            DbError::FolderTaken(message) => {
                Refusal::field(ServerCode::GraphFolderTaken, "folder", message)
            }
            DbError::InUse {
                message,
                dependents,
            } => Refusal::about(ServerCode::ResourceInUse, message, dependents),
            e => {
                tracing::error!(error = %e, "database failure");
                Refusal::internal()
            }
        }
    }
}

/// The extended code of a constraint the schema enforced
/// (`SQLITE_CONSTRAINT_FOREIGNKEY`, `…_UNIQUE`, …), when that is what failed.
pub(crate) fn constraint(e: &rusqlite::Error) -> Option<std::ffi::c_int> {
    match e {
        rusqlite::Error::SqliteFailure(err, _)
            if err.code == rusqlite::ErrorCode::ConstraintViolation =>
        {
            Some(err.extended_code)
        }
        _ => None,
    }
}

/// A JSON column, decoded strictly: a value that does not parse is an error
/// naming the column, never a default.
pub(crate) fn json_column<T: DeserializeOwned>(
    row: &rusqlite::Row<'_>,
    column: &str,
) -> rusqlite::Result<T> {
    let text: String = row.get(column)?;
    serde_json::from_str(&text).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(
            row.as_ref().column_index(column).unwrap_or(0),
            rusqlite::types::Type::Text,
            Box::new(e),
        )
    })
}

/// A nullable JSON column, decoded as strictly as [`json_column`].
pub(crate) fn json_column_opt<T: DeserializeOwned>(
    row: &rusqlite::Row<'_>,
    column: &str,
) -> rusqlite::Result<Option<T>> {
    match row.get::<_, Option<String>>(column)? {
        None => Ok(None),
        Some(_) => json_column(row, column).map(Some),
    }
}

/// Who created a row and when: `created_by`, `created_by_name`, `created_at`.
pub(crate) fn created_columns(row: &rusqlite::Row<'_>) -> rusqlite::Result<Provenance> {
    Ok(Provenance {
        created_by: Actor {
            id: row.get("created_by")?,
            name: row.get("created_by_name")?,
        },
        created_at: row.get("created_at")?,
        updated_by: None,
        updated_at: None,
    })
}

/// Who owns a row: `owner`, `owner_name`.
pub(crate) fn owner_columns(row: &rusqlite::Row<'_>) -> rusqlite::Result<Actor> {
    Ok(Actor {
        id: row.get("owner")?,
        name: row.get("owner_name")?,
    })
}

/// [`created_columns`], and who changed the row last and when, if anyone has.
pub(crate) fn provenance_columns(row: &rusqlite::Row<'_>) -> rusqlite::Result<Provenance> {
    let updated_by = match (
        row.get::<_, Option<String>>("updated_by")?,
        row.get::<_, Option<String>>("updated_by_name")?,
    ) {
        (Some(id), Some(name)) => Some(Actor { id, name }),
        _ => None,
    };
    Ok(Provenance {
        updated_by,
        updated_at: row.get("updated_at")?,
        ..created_columns(row)?
    })
}

/// An enum stored as its wire spelling, decoded strictly.
pub(crate) fn enum_column<T: FromStr>(
    row: &rusqlite::Row<'_>,
    column: &str,
) -> rusqlite::Result<T> {
    let text: String = row.get(column)?;
    text.parse().map_err(|_| {
        rusqlite::Error::FromSqlConversionFailure(
            row.as_ref().column_index(column).unwrap_or(0),
            rusqlite::types::Type::Text,
            format!("unknown {column} {text:?}").into(),
        )
    })
}

#[derive(Clone)]
pub struct Database {
    write_conn: Arc<Mutex<Connection>>,
    read_conns: Arc<[Mutex<Connection>]>,
    next_read: Arc<AtomicUsize>,
    secret_key: SecretKey,
}

impl Database {
    pub fn open(path: &Path, secret_key: SecretKey) -> Result<Self, String> {
        let write_conn = open_conn(path)?;
        write_conn
            .execute_batch(
                "PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;",
            )
            .map_err(|e| format!("write conn pragmas: {e}"))?;
        apply_schema(&write_conn)?;

        let read_conns = (0..READ_POOL_SIZE)
            .map(|_| {
                let conn = open_conn(path)?;
                conn.execute_batch(
                    "PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA query_only=ON;",
                )
                .map_err(|e| format!("read conn pragmas: {e}"))?;
                Ok(Mutex::new(conn))
            })
            .collect::<Result<Vec<_>, String>>()?;

        Ok(Self {
            write_conn: Arc::new(Mutex::new(write_conn)),
            read_conns: read_conns.into(),
            next_read: Arc::new(AtomicUsize::new(0)),
            secret_key,
        })
    }

    /// The key the AI model's key is sealed under.
    pub fn secret_key(&self) -> &SecretKey {
        &self.secret_key
    }

    /// The one write connection.
    pub async fn write(&self) -> MutexGuard<'_, Connection> {
        self.write_conn.lock().await
    }

    /// A free read connection, or — when all are busy — the next one in turn.
    pub async fn read(&self) -> MutexGuard<'_, Connection> {
        for conn in self.read_conns.iter() {
            if let Ok(guard) = conn.try_lock() {
                return guard;
            }
        }
        let turn = self.next_read.fetch_add(1, Ordering::Relaxed) % self.read_conns.len();
        self.read_conns[turn].lock().await
    }
}

fn open_conn(path: &Path) -> Result<Connection, String> {
    Connection::open(path).map_err(|e| format!("failed to open connection: {e}"))
}

// Who wrote a row is kept twice: `*_by` is the Keycloak `sub`, what
// authorization compares; `*_by_name` is what they were called when they wrote
// it, for people to read. `updated_*` stay NULL until a row is changed.
const SCHEMA: &str = "
-- A connection is a location and nothing that opens it: every credential is
-- vended by the platform's storage service, for one request.
CREATE TABLE connections (
    name            TEXT PRIMARY KEY,
    target          TEXT NOT NULL CHECK (json_type(target) = 'object'),
    direction       TEXT GENERATED ALWAYS AS (json_extract(target, '$.direction')) VIRTUAL,
    -- Who owns it: a `sub`, or 'workspace' for what the instance declares.
    -- What permissions read; who created it is kept apart, and never changes.
    owner           TEXT NOT NULL,
    owner_name      TEXT NOT NULL,
    created_by      TEXT NOT NULL,
    created_by_name TEXT NOT NULL,
    created_at      TEXT NOT NULL,
    updated_by      TEXT,
    updated_by_name TEXT,
    updated_at      TEXT,
    validation      TEXT
);
-- Exactly one write sink per workspace.
CREATE UNIQUE INDEX connections_one_sink ON connections(direction) WHERE direction = 'sink';

-- The assistant's conversation a graph was built from: its messages as the
-- web stores them — structure only, never a row of anyone's data — opaque to
-- keasy, read and replaced whole.
CREATE TABLE conversations (
    id              TEXT PRIMARY KEY,
    messages        TEXT NOT NULL CHECK (json_type(messages) = 'array'),
    -- Who owns it: a `sub`, or 'workspace' once its owner has left.
    owner           TEXT NOT NULL,
    owner_name      TEXT NOT NULL,
    created_by      TEXT NOT NULL,
    created_by_name TEXT NOT NULL,
    created_at      TEXT NOT NULL,
    updated_by      TEXT,
    updated_by_name TEXT,
    updated_at      TEXT
);

CREATE TABLE graphs (
    id              TEXT PRIMARY KEY,
    name            TEXT,
    status          TEXT NOT NULL DEFAULT 'draft',
    created_at      TEXT NOT NULL,
    started_at      TEXT,
    completed_at    TEXT,
    -- The run's lease: taken by run and renewed by its runner; a running
    -- graph whose lease has lapsed is swept to failed.
    heartbeat_at    TEXT,
    -- Who runs the graph, or ran it last: the only one whose reports count.
    runner          TEXT CHECK (status <> 'running' OR runner IS NOT NULL),
    runner_name     TEXT CHECK ((runner IS NULL) = (runner_name IS NULL)),
    cancel_requested INTEGER NOT NULL DEFAULT 0 CHECK (cancel_requested IN (0, 1)),
    problem         TEXT CHECK (problem IS NULL OR json_valid(problem)),
    -- Who owns it: a `sub`, or 'workspace' for what the instance declares.
    -- What permissions read; who created it is kept apart, and never changes.
    owner           TEXT NOT NULL,
    owner_name      TEXT NOT NULL,
    created_by      TEXT NOT NULL,
    created_by_name TEXT NOT NULL,
    sink_connection TEXT NOT NULL REFERENCES connections (name)
        ON UPDATE CASCADE ON DELETE RESTRICT,
    folder          TEXT CHECK (status = 'draft' OR folder IS NOT NULL),
    script          TEXT,
    -- The conversation it was built from; a graph outlives it.
    conversation    TEXT REFERENCES conversations (id) ON DELETE SET NULL
);
-- A folder holds one graph's output: drafts may share one, nothing else does.
CREATE UNIQUE INDEX graphs_one_folder ON graphs(sink_connection, folder) WHERE status <> 'draft';

-- A graph's saved dashboard: opaque to keasy, gone with the graph.
CREATE TABLE dashboards (
    graph_id          TEXT PRIMARY KEY REFERENCES graphs (id) ON DELETE CASCADE,
    spec            TEXT NOT NULL CHECK (json_type(spec) = 'object'),
    created_by      TEXT NOT NULL,
    created_by_name TEXT NOT NULL,
    created_at      TEXT NOT NULL,
    updated_by      TEXT,
    updated_by_name TEXT,
    updated_at      TEXT
);

-- A graph's rules: one SHACL shapes graph, Turtle, and the name of the file
-- it was dropped as, opaque to keasy (rudof reads it in the browser), gone
-- with the graph.
CREATE TABLE rules (
    graph_id        TEXT PRIMARY KEY REFERENCES graphs (id) ON DELETE CASCADE,
    name            TEXT NOT NULL,
    shapes          TEXT NOT NULL,
    created_by      TEXT NOT NULL,
    created_by_name TEXT NOT NULL,
    created_at      TEXT NOT NULL,
    updated_by      TEXT,
    updated_by_name TEXT,
    updated_at      TEXT
);

-- What an imported graph imports (`GraphImport`, JSON): its RDF files and the
-- names given its types. A graph has this or a script. Beside the graph and
-- not a column of it, so the table is added to a database without remaking it.
CREATE TABLE graph_imports (
    graph_id        TEXT PRIMARY KEY REFERENCES graphs (id) ON DELETE CASCADE,
    spec            TEXT NOT NULL CHECK (json_valid(spec))
);

-- The shape documents a program's graph keeps beside it (`Graph::documents`,
-- a JSON object: the reference the program writes → the document's text),
-- opaque to keasy. Beside the graph, as `graph_imports` is, and for the same
-- reason.
CREATE TABLE graph_documents (
    graph_id        TEXT PRIMARY KEY REFERENCES graphs (id) ON DELETE CASCADE,
    spec            TEXT NOT NULL CHECK (json_type(spec) = 'object')
);

-- The OpenAI-compatible endpoints the workspace's Ask and assistant call, set
-- by an admin, each with the models it offers (a JSON array of names). The key
-- is sealed (AES-256-GCM, AAD = 'ai-connection:' || id); NULL for an endpoint
-- that takes none, such as a local Ollama.
CREATE TABLE ai_connections (
    id              TEXT PRIMARY KEY,
    name            TEXT NOT NULL,
    base_url        TEXT NOT NULL,
    api_key         BLOB,
    models          TEXT NOT NULL CHECK (json_type(models) = 'array'),
    updated_by      TEXT NOT NULL,
    updated_by_name TEXT NOT NULL,
    updated_at      TEXT NOT NULL
);

-- How much of the data a model reads of each query it runs: its first rows, at
-- most this many, whichever model. One row, or none for the default (100). A
-- table of its own, not a column of ai_connections: a workspace's database
-- gains a table on update and keeps what it holds, where a changed table is
-- refused.
CREATE TABLE ai_shared (
    id         INTEGER PRIMARY KEY CHECK (id = 1),
    query_rows INTEGER NOT NULL CHECK (query_rows BETWEEN 1 AND 1000)
);
";

/// Every table and index a fresh database of `schema` holds.
fn objects_of(schema: &str) -> Result<Vec<(String, String)>, String> {
    rusqlite::Connection::open_in_memory()
        .and_then(|fresh| {
            fresh.execute_batch(schema)?;
            objects(&fresh)
        })
        .map_err(|e| format!("build expected schema: {e}"))
}

/// Tables an earlier build created and this one no longer has, dropped from a
/// database that is otherwise this build's. `ai_model`, the one external model,
/// became `ai_connections` on 2026-12-29, and its row is not carried over: the
/// admin connects that model again, as a connection, in Settings. Carrying it
/// over would be the migration this file says it does not do, for one row an
/// admin types in a minute. An entry leaves the list when no workspace can still
/// hold its table; what would reverse dropping is a retired table holding
/// something an admin cannot type again.
const RETIRED: &[&str] = &["ai_model"];

/// Create the schema in an empty database, or check that a non-empty one holds
/// exactly it. There are no migrations: a database of another schema is refused
/// untouched, and created again empty — with one exception, a build that only
/// adds. A database whose every table and index is this build's, word for word,
/// and that lacks only tables and indexes this build adds, gets them, in one
/// transaction, and keeps everything it holds: an update that adds a table
/// (`ai_shared`) does not cost a workspace its graphs; and a table this build
/// retired ([`RETIRED`]) is dropped in the same transaction. Anything else that
/// differs — a table changed or gone, an object this build does not know — is
/// refused as before.
pub fn apply_schema(conn: &rusqlite::Connection) -> Result<(), String> {
    let existing = objects(conn).map_err(|e| format!("read schema: {e}"))?;
    if existing.is_empty() {
        return conn
            .execute_batch(&format!("BEGIN; {SCHEMA} COMMIT;"))
            .map_err(|e| format!("create schema: {e}"));
    }
    let expected = objects_of(SCHEMA)?;
    let (retired, existing): (Vec<_>, Vec<_>) = existing
        .into_iter()
        .partition(|(name, _)| RETIRED.contains(&name.as_str()));
    if existing == expected && retired.is_empty() {
        return Ok(());
    }
    let added = additions(&existing, &expected).ok_or_else(|| {
        "the database was created by a different schema than this build's. \
         Schema changes are not migrated: delete the data volume (dev: \
         `make clean`, or `docker compose down -v`) and start again"
            .to_string()
    })?;
    let tx = conn
        .unchecked_transaction()
        .map_err(|e| format!("add to schema: {e}"))?;
    for (name, _) in &retired {
        tx.execute_batch(&format!("DROP TABLE {name};"))
            .map_err(|e| format!("drop {name}: {e}"))?;
    }
    for (name, sql) in &added {
        tx.execute_batch(sql)
            .map_err(|e| format!("add {name} to schema: {e}"))?;
    }
    tx.commit().map_err(|e| format!("add to schema: {e}"))?;
    let names: Vec<&str> = added.iter().map(|(name, _)| name.as_str()).collect();
    let dropped: Vec<&str> = retired.iter().map(|(name, _)| name.as_str()).collect();
    tracing::info!(added = ?names, dropped = ?dropped, "schema: added this build's new tables and indexes, dropped its retired ones");
    Ok(())
}

/// What `existing` lacks of `expected`, tables before indexes, when that is all
/// that differs: every object it holds is one of `expected`'s, as written, and
/// every one it lacks is a table or an index. `None` for any other difference.
fn additions(
    existing: &[(String, String)],
    expected: &[(String, String)],
) -> Option<Vec<(String, String)>> {
    if !existing.iter().all(|object| expected.contains(object)) {
        return None;
    }
    let kind = |sql: &str| {
        let sql = sql.trim_start().to_ascii_uppercase();
        if sql.starts_with("CREATE TABLE") {
            Some(0)
        } else if sql.starts_with("CREATE INDEX") || sql.starts_with("CREATE UNIQUE INDEX") {
            Some(1)
        } else {
            None
        }
    };
    let mut missing: Vec<(u8, (String, String))> = Vec::new();
    for object in expected.iter().filter(|object| !existing.contains(object)) {
        missing.push((kind(&object.1)?, object.clone()));
    }
    missing.sort_by_key(|(kind, _)| *kind);
    Some(missing.into_iter().map(|(_, object)| object).collect())
}

/// Every table and index the database defines, with the SQL that created it.
fn objects(conn: &rusqlite::Connection) -> rusqlite::Result<Vec<(String, String)>> {
    conn.prepare(
        "SELECT name, sql FROM sqlite_master
         WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'
         ORDER BY name",
    )?
    .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
    .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_fresh_database_gets_the_schema_and_accepts_it_again() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        apply_schema(&conn).unwrap();
        apply_schema(&conn).unwrap();
        let tables: i64 = conn
            .query_row(
                "SELECT count(*) FROM sqlite_master WHERE type='table' AND name IN \
                 ('connections','graphs','dashboards','rules','conversations')",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(tables, 5);
    }

    /// Messages are a JSON array, or nothing is stored.
    #[test]
    fn a_conversation_holds_an_array_of_messages() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        apply_schema(&conn).unwrap();
        let insert = |messages: &str| {
            conn.execute(
                "INSERT INTO conversations (id, messages, owner, owner_name, created_by, created_by_name, created_at)
                     VALUES (?1, ?2, 'u-1', 'Ana', 'u-1', 'Ana', 't')",
                [messages, messages],
            )
        };
        assert!(insert("[]").is_ok());
        assert!(insert("{}").is_err());
        assert!(insert("not json").is_err());
    }

    /// A workspace's database from before `ai_shared`: the table is added, and
    /// what the database holds stays.
    #[test]
    fn a_database_of_an_older_build_gains_the_new_table_and_keeps_its_rows() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        apply_schema(&conn).unwrap();
        conn.execute_batch(
            "DROP TABLE ai_shared;
             INSERT INTO conversations (id, messages, owner, owner_name, created_by, created_by_name, created_at)
                 VALUES ('c-1', '[]', 'u-1', 'Ana', 'u-1', 'Ana', 't');",
        )
        .unwrap();

        apply_schema(&conn).unwrap();
        assert_eq!(objects(&conn).unwrap(), objects_of(SCHEMA).unwrap());
        let kept: i64 = conn
            .query_row("SELECT count(*) FROM conversations", [], |r| r.get(0))
            .unwrap();
        assert_eq!(kept, 1, "the conversation is still there");
        apply_schema(&conn).unwrap();
    }

    /// Only adding is taken: a table this build has, written otherwise, is
    /// refused, and nothing is added on the way out.
    #[test]
    fn a_table_changed_is_refused_even_beside_a_missing_one() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        apply_schema(&conn).unwrap();
        conn.execute_batch(
            "DROP TABLE ai_shared;
             DROP TABLE rules;
             CREATE TABLE rules (graph_id TEXT PRIMARY KEY);",
        )
        .unwrap();

        let err = apply_schema(&conn).unwrap_err();
        assert!(err.contains("delete the data volume"), "{err}");
        let added: i64 = conn
            .query_row(
                "SELECT count(*) FROM sqlite_master WHERE name = 'ai_shared'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(added, 0, "a refused database is left as it was");
    }

    /// A workspace's database from before `ai_connections`: the retired
    /// `ai_model` goes, the new table comes, and the graphs stay.
    #[test]
    fn a_retired_table_is_dropped_and_its_successor_added() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        apply_schema(&conn).unwrap();
        conn.execute_batch(
            "DROP TABLE ai_connections;
             CREATE TABLE ai_model (id INTEGER PRIMARY KEY CHECK (id = 1), base_url TEXT NOT NULL);
             INSERT INTO ai_model VALUES (1, 'https://api.openai.com/v1');
             INSERT INTO conversations (id, messages, owner, owner_name, created_by, created_by_name, created_at)
                 VALUES ('c-1', '[]', 'u-1', 'Ana', 'u-1', 'Ana', 't');",
        )
        .unwrap();

        apply_schema(&conn).unwrap();
        assert_eq!(objects(&conn).unwrap(), objects_of(SCHEMA).unwrap());
        let kept: i64 = conn
            .query_row("SELECT count(*) FROM conversations", [], |r| r.get(0))
            .unwrap();
        assert_eq!(kept, 1);
    }

    #[test]
    fn a_database_from_another_schema_is_refused_untouched() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE user_sessions (user_id TEXT PRIMARY KEY);")
            .unwrap();

        let err = apply_schema(&conn).unwrap_err();
        assert!(err.contains("delete the data volume"), "{err}");
        let kept: i64 = conn
            .query_row(
                "SELECT count(*) FROM sqlite_master WHERE name = 'user_sessions'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(kept, 1, "nothing is dropped on the way out");
    }
}
