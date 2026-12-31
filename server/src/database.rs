//! The one database every workspace shares: Postgres, a row per workspace's datum, and
//! Row-Level Security under every row (`migrations/`, `docs/design/multitenancy.md`).
//!
//! Nothing here reads or writes a row without saying for whom. A [`Tx`] is the only way to
//! the tables, and opening one sets `app.workspace_id` and `app.sub` with `SET LOCAL`, which
//! the policies compare each row with: a query that forgets its workspace still sees only its
//! workspace's rows, because Postgres filters below it, and the settings die with the
//! transaction, so a pooled connection never carries one request's workspace into the next.
//! The server connects as `keasy_app`, which owns no table and does not bypass RLS; the tables
//! are `keasy_migrator`'s, applied by `keasy-server migrate` ([`migrate`]) and never by the
//! server it serves.

use std::ops::{Deref, DerefMut};

use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use sqlx::{ConnectOptions, Connection, PgConnection, PgPool, Postgres, Row, Transaction};
use uuid::Uuid;

use crate::domain::{Actor, Provenance};
use crate::error::{Refusal, ServerCode};

/// What reading or writing the database can fail with.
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
    Sql(#[from] sqlx::Error),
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

/// A constraint the schema enforced, when that is what refused a statement.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Violated<'a> {
    /// A primary key or a unique index, by name.
    Unique(&'a str),
    ForeignKey,
    Check,
}

/// Which constraint refused `e`, if one did (SQLSTATE class 23).
pub(crate) fn violated(e: &sqlx::Error) -> Option<Violated<'_>> {
    let sqlx::Error::Database(db) = e else {
        return None;
    };
    match db.code().as_deref() {
        Some("23505") => Some(Violated::Unique(db.constraint().unwrap_or_default())),
        Some("23503") => Some(Violated::ForeignKey),
        Some("23514") => Some(Violated::Check),
        _ => None,
    }
}

/// Who created a row and when: `created_by`, `created_by_name`, `created_at`.
pub(crate) fn created_columns(row: &sqlx::postgres::PgRow) -> sqlx::Result<Provenance> {
    Ok(Provenance {
        created_by: Actor {
            id: row.try_get("created_by")?,
            name: row.try_get("created_by_name")?,
        },
        created_at: row.try_get("created_at")?,
        updated_by: None,
        updated_at: None,
    })
}

/// Who owns a row: `owner`, `owner_name`.
pub(crate) fn owner_columns(row: &sqlx::postgres::PgRow) -> sqlx::Result<Actor> {
    Ok(Actor {
        id: row.try_get("owner")?,
        name: row.try_get("owner_name")?,
    })
}

/// [`created_columns`], and who changed the row last and when, if anyone has.
pub(crate) fn provenance_columns(row: &sqlx::postgres::PgRow) -> sqlx::Result<Provenance> {
    let updated_by = match (
        row.try_get::<Option<String>, _>("updated_by")?,
        row.try_get::<Option<String>, _>("updated_by_name")?,
    ) {
        (Some(id), Some(name)) => Some(Actor { id, name }),
        _ => None,
    };
    Ok(Provenance {
        updated_by,
        updated_at: row.try_get("updated_at")?,
        ..created_columns(row)?
    })
}

/// A JSON column, decoded strictly: a value that does not parse is an error
/// naming the column, never a default.
pub(crate) fn json_column<T: serde::de::DeserializeOwned>(
    row: &sqlx::postgres::PgRow,
    column: &str,
) -> sqlx::Result<T> {
    let value: serde_json::Value = row.try_get(column)?;
    serde_json::from_value(value).map_err(|e| sqlx::Error::ColumnDecode {
        index: column.into(),
        source: Box::new(e),
    })
}

/// A nullable JSON column, decoded as strictly as [`json_column`].
pub(crate) fn json_column_opt<T: serde::de::DeserializeOwned>(
    row: &sqlx::postgres::PgRow,
    column: &str,
) -> sqlx::Result<Option<T>> {
    let value: Option<serde_json::Value> = row.try_get(column)?;
    value
        .map(|v| {
            serde_json::from_value(v).map_err(|e| sqlx::Error::ColumnDecode {
                index: column.into(),
                source: Box::new(e),
            })
        })
        .transpose()
}

/// An enum stored as its wire spelling, decoded strictly.
pub(crate) fn enum_column<T: std::str::FromStr>(
    row: &sqlx::postgres::PgRow,
    column: &str,
) -> sqlx::Result<T> {
    let text: String = row.try_get(column)?;
    text.parse().map_err(|_| sqlx::Error::ColumnDecode {
        index: column.into(),
        source: format!("unknown {column} {text:?}").into(),
    })
}

/// The pool of `keasy_app` connections.
#[derive(Clone)]
pub struct Database {
    pool: PgPool,
}

/// Every migration this build knows, in `migrations/`.
/// Every migration this build carries. `ignore_missing`: see [`migrate`].
static MIGRATOR: sqlx::migrate::Migrator = sqlx::migrate::Migrator {
    ignore_missing: true,
    ..sqlx::migrate!("./migrations")
};

/// Apply every migration this build carries, as the role that owns the tables
/// (`keasy_migrator`). `keasy-server migrate` runs it before a server of that
/// release starts — each pod's init container in the chart; it takes Postgres's
/// advisory lock, so two at once apply each migration once.
///
/// A database migrated by a newer release is not refused: while an update
/// rolls, an old pod that restarts runs its own, older migrations, which are
/// already applied, and must start. That is what makes a migration additive
/// while two releases run side by side, and what would reverse it is a
/// migration that drops what the older release still reads.
pub async fn migrate(url: &str) -> Result<(), String> {
    let mut conn = PgConnection::connect(url)
        .await
        .map_err(|e| format!("connect to migrate: {e}"))?;
    MIGRATOR
        .run(&mut conn)
        .await
        .map_err(|e| format!("migrate: {e}"))
}

impl Database {
    /// A pool on `url`, refused unless the database holds every migration this
    /// build carries: a server never migrates, and never serves a schema older
    /// than its own.
    pub async fn connect(url: &str, max_connections: u32) -> Result<Self, String> {
        let options: PgConnectOptions = url
            .parse()
            .map_err(|e| format!("KEASY_DATABASE_URL: {e}"))?;
        let pool = PgPoolOptions::new()
            .max_connections(max_connections)
            .acquire_timeout(std::time::Duration::from_secs(5))
            .connect_with(options.disable_statement_logging())
            .await
            .map_err(|e| format!("connect to the database: {e}"))?;
        let db = Self { pool };
        db.check_migrated().await?;
        Ok(db)
    }

    async fn check_migrated(&self) -> Result<(), String> {
        let applied: Vec<i64> = sqlx::query_scalar(
            "SELECT version FROM _sqlx_migrations WHERE success ORDER BY version",
        )
        .fetch_all(&self.pool)
        .await
        .map_err(|e| {
            format!("read the applied migrations (run `keasy-server migrate` first): {e}")
        })?;
        let missing: Vec<i64> = MIGRATOR
            .iter()
            .map(|m| m.version)
            .filter(|v| !applied.contains(v))
            .collect();
        if missing.is_empty() {
            Ok(())
        } else {
            Err(format!(
                "the database lacks migrations {missing:?}: run `keasy-server migrate` with this release first"
            ))
        }
    }

    /// Whether the database answers, for readiness.
    pub async fn ping(&self) -> bool {
        sqlx::query("SELECT 1").execute(&self.pool).await.is_ok()
    }

    /// A transaction for `workspace` on behalf of `sub`: the only door to the
    /// tables. Every row it reads or writes is that workspace's.
    pub(crate) async fn begin(&self, workspace: Uuid, sub: &str) -> DbResult<Tx> {
        let mut tx = self.pool.begin().await?;
        sqlx::query(
            "SELECT set_config('app.workspace_id', $1, true), set_config('app.sub', $2, true)",
        )
        .bind(workspace.to_string())
        .bind(sub)
        .execute(&mut *tx)
        .await?;
        Ok(Tx(tx))
    }

    /// The workspace whose alias is `alias`, if one has been provisioned.
    pub(crate) async fn workspace_of(&self, alias: &str) -> DbResult<Option<Uuid>> {
        Ok(sqlx::query_scalar("SELECT workspace_of($1)")
            .bind(alias)
            .fetch_one(&self.pool)
            .await?)
    }

    /// Record the organization `id`, `alias` as a workspace, the first time a
    /// member's token names it. Whether it is new.
    pub(crate) async fn provision(&self, id: Uuid, alias: &str) -> DbResult<bool> {
        Ok(sqlx::query_scalar("SELECT provision_workspace($1, $2, $3)")
            .bind(id)
            .bind(alias)
            .bind(crate::domain::now_iso8601())
            .fetch_one(&self.pool)
            .await?)
    }
}

/// One workspace's transaction ([`Database::begin`]). Dropped without
/// [`Tx::commit`], it rolls back.
pub struct Tx(Transaction<'static, Postgres>);

impl Tx {
    pub async fn commit(self) -> DbResult<()> {
        Ok(self.0.commit().await?)
    }
}

impl Deref for Tx {
    type Target = PgConnection;
    fn deref(&self) -> &PgConnection {
        &self.0
    }
}

impl DerefMut for Tx {
    fn deref_mut(&mut self) -> &mut PgConnection {
        &mut self.0
    }
}

#[cfg(any(test, feature = "testing"))]
/// A database of its own for each test, on the Postgres `KEASY_TEST_DATABASE_URL`
/// names (a superuser's URL; `postgres://postgres@localhost:5432/postgres` when
/// unset): created, migrated as `keasy_migrator`, and opened as `keasy_app`, the
/// roles a deployment has — so a test meets RLS exactly as the server does.
pub mod scratch {
    use super::*;

    const ROLES: &str = "
        DO $$ BEGIN
            IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'keasy_migrator') THEN
                CREATE ROLE keasy_migrator LOGIN PASSWORD 'migrator';
            END IF;
            IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'keasy_app') THEN
                CREATE ROLE keasy_app LOGIN PASSWORD 'app' NOBYPASSRLS;
            END IF;
        END $$;";

    /// The admin URL tests create databases with.
    pub fn admin_url() -> String {
        std::env::var("KEASY_TEST_DATABASE_URL")
            .unwrap_or_else(|_| "postgres://postgres@localhost:5432/postgres".into())
    }

    /// A fresh, migrated database; the URL the server connects to it with.
    pub async fn database() -> String {
        let admin: PgConnectOptions = admin_url().parse().expect("KEASY_TEST_DATABASE_URL");
        let mut conn = admin
            .connect()
            .await
            .expect("a Postgres for tests: set KEASY_TEST_DATABASE_URL");
        // Two tests creating the roles at once race on pg_authid: one lock between them.
        sqlx::query("SELECT pg_advisory_lock(4242)")
            .execute(&mut conn)
            .await
            .unwrap();
        sqlx::raw_sql(ROLES).execute(&mut conn).await.unwrap();
        let name = format!("keasy_test_{}", Uuid::new_v4().simple());
        // One statement each: several in one string run as one transaction, and
        // CREATE DATABASE refuses to.
        for statement in [
            format!("CREATE DATABASE {name} OWNER keasy_migrator"),
            format!("REVOKE CONNECT ON DATABASE {name} FROM PUBLIC"),
            format!("GRANT CONNECT ON DATABASE {name} TO keasy_app"),
        ] {
            sqlx::raw_sql(&statement).execute(&mut conn).await.unwrap();
        }
        sqlx::query("SELECT pg_advisory_unlock(4242)")
            .execute(&mut conn)
            .await
            .unwrap();
        let as_role = |user: &str, password: &str| {
            admin
                .clone()
                .database(&name)
                .username(user)
                .password(password)
                .to_url_lossy()
                .to_string()
        };
        migrate(&as_role("keasy_migrator", "migrator"))
            .await
            .unwrap();
        as_role("keasy_app", "app")
    }

    /// [`database`], opened.
    pub async fn open() -> Database {
        Database::connect(&database().await, 4).await.unwrap()
    }

    /// A workspace in `db`, provisioned as a member's token would; its id.
    pub async fn workspace(db: &Database, alias: &str) -> Uuid {
        let id = Uuid::new_v4();
        db.provision(id, alias).await.unwrap();
        id
    }

    /// A transaction in `workspace`, for `sub`.
    pub async fn tx(db: &Database, workspace: Uuid, sub: &str) -> Tx {
        db.begin(workspace, sub).await.unwrap()
    }

    /// The organization `id`, `alias` provisioned as its first member would.
    pub async fn provision(db: &Database, id: Uuid, alias: &str) {
        db.provision(id, alias).await.unwrap();
    }

    /// A fixture's authorization: what a test stores is nobody's request.
    pub fn authorized<T>(object: T) -> crate::authentication::permission::Authorized<T> {
        crate::authentication::permission::Authorized::new(object)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The guard on RLS: every table in the schema has it forced, with a policy
    /// that names the workspace. A table added without one is the likeliest way
    /// one workspace's rows reach another.
    #[tokio::test]
    async fn every_table_is_isolated_by_workspace() {
        let db = scratch::open().await;
        let unguarded: Vec<String> = sqlx::query_scalar(
            "SELECT c.relname::text FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname <> '_sqlx_migrations'
               AND NOT (c.relrowsecurity AND c.relforcerowsecurity AND EXISTS (
                   SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname
                     AND p.qual LIKE '%app_workspace()%' AND p.with_check LIKE '%app_workspace()%'))
             ORDER BY 1",
        )
        .fetch_all(&db.pool)
        .await
        .unwrap();
        assert!(
            unguarded.is_empty(),
            "tables without workspace RLS: {unguarded:?}"
        );
    }

    /// One workspace's transaction sees none of another's rows, writes none
    /// into it, and a transaction that names no workspace sees nothing.
    #[tokio::test]
    async fn a_workspace_sees_and_writes_only_its_own_rows() {
        let db = scratch::open().await;
        let acme = scratch::workspace(&db, "acme").await;
        let globex = scratch::workspace(&db, "globex").await;

        let mut tx = scratch::tx(&db, acme, "u-1").await;
        sqlx::query("INSERT INTO ai_shared (query_rows) VALUES (7)")
            .execute(&mut *tx)
            .await
            .unwrap();
        let foreign =
            sqlx::query("INSERT INTO ai_shared (workspace_id, query_rows) VALUES ($1, 8)")
                .bind(globex)
                .execute(&mut *tx)
                .await;
        assert!(foreign.is_err(), "a row for another workspace is refused");
        drop(tx);
        let mut tx = scratch::tx(&db, acme, "u-1").await;
        sqlx::query("INSERT INTO ai_shared (query_rows) VALUES (7)")
            .execute(&mut *tx)
            .await
            .unwrap();
        tx.commit().await.unwrap();

        let mut tx = scratch::tx(&db, globex, "u-2").await;
        let seen: i64 = sqlx::query_scalar("SELECT count(*) FROM ai_shared")
            .fetch_one(&mut *tx)
            .await
            .unwrap();
        assert_eq!(seen, 0, "globex sees none of acme's rows");
        let seen: i64 = sqlx::query_scalar("SELECT count(*) FROM workspaces")
            .fetch_one(&mut *tx)
            .await
            .unwrap();
        assert_eq!(seen, 1, "nor acme's workspace");
        drop(tx);

        let seen: i64 = sqlx::query_scalar("SELECT count(*) FROM ai_shared")
            .fetch_one(&db.pool)
            .await
            .unwrap();
        assert_eq!(seen, 0, "no workspace set, no row seen");
    }

    /// A workspace is provisioned once; an alias Keycloak gave a new id moves to it.
    #[tokio::test]
    async fn a_workspace_is_provisioned_once_by_its_organization_id() {
        let db = scratch::open().await;
        let id = Uuid::new_v4();
        assert!(db.provision(id, "acme").await.unwrap());
        assert!(!db.provision(id, "acme").await.unwrap());
        assert_eq!(db.workspace_of("acme").await.unwrap(), Some(id));
        let again = Uuid::new_v4();
        assert!(db.provision(again, "acme").await.unwrap());
        assert_eq!(db.workspace_of("acme").await.unwrap(), Some(again));
        assert_eq!(db.workspace_of("globex").await.unwrap(), None);
    }
}
