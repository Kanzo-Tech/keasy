//! The `connections` table: a name and a location, and nothing that opens it.

use sqlx::Row;
use sqlx::postgres::PgRow;

use crate::authentication::permission::{Authorized, Kind};
use crate::database::{
    DbError, DbResult, Tx, Violated, json_column, json_column_opt, owner_columns,
    provenance_columns, violated,
};
use crate::domain::{Actor, ConnectionView, ValidationReport};

const COLUMNS: &str = "name, target, owner, owner_name, created_by, \
                       created_by_name, created_at, updated_by, updated_by_name, updated_at, \
                       validation";

fn row(r: &PgRow) -> sqlx::Result<ConnectionView> {
    Ok(ConnectionView {
        name: r.try_get("name")?,
        target: json_column(r, "target")?,
        owner: owner_columns(r)?,
        provenance: provenance_columns(r)?,
        validation: json_column_opt(r, "validation")?,
        can: Default::default(),
    })
}

/// A write the schema refused is the caller's to fix, not a failure of the store.
fn refused(connection: &ConnectionView, e: sqlx::Error) -> DbError {
    match violated(&e) {
        Some(Violated::Unique("connections_pkey")) => DbError::AlreadyExists(format!(
            "a connection named {:?} exists already",
            connection.name
        )),
        Some(Violated::Unique(_)) => {
            DbError::AlreadyExists("the workspace has a sink already".into())
        }
        _ => e.into(),
    }
}

/// Store `connection` as it stands, created by `by` and owned as
/// [`Actor::as_owner`] says; its timestamps are the store's.
pub async fn insert(
    tx: &mut Tx,
    _: &Authorized<Kind>,
    connection: &ConnectionView,
    by: &Actor,
) -> DbResult<()> {
    let owner = by.as_owner();
    sqlx::query(
        "INSERT INTO connections
             (name, target, owner, owner_name, created_by, created_by_name,
              created_at, validation)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
    )
    .bind(&connection.name)
    .bind(serde_json::to_value(&connection.target)?)
    .bind(&owner.id)
    .bind(&owner.name)
    .bind(&by.id)
    .bind(&by.name)
    .bind(crate::domain::now_iso8601())
    .bind(
        connection
            .validation
            .as_ref()
            .map(serde_json::to_value)
            .transpose()?,
    )
    .execute(&mut **tx)
    .await
    .map_err(|e| refused(connection, e))?;
    Ok(())
}

pub async fn get(tx: &mut Tx, name: &str) -> DbResult<Option<ConnectionView>> {
    Ok(sqlx::query(&format!(
        "SELECT {COLUMNS} FROM connections WHERE name = $1"
    ))
    .bind(name)
    .try_map(|r: PgRow| row(&r))
    .fetch_optional(&mut **tx)
    .await?)
}

/// The workspace's one sink, if it has one.
pub async fn sink(tx: &mut Tx) -> DbResult<Option<ConnectionView>> {
    Ok(sqlx::query(&format!(
        "SELECT {COLUMNS} FROM connections WHERE direction = 'sink'"
    ))
    .try_map(|r: PgRow| row(&r))
    .fetch_optional(&mut **tx)
    .await?)
}

/// Every connection.
pub async fn list(tx: &mut Tx) -> DbResult<Vec<ConnectionView>> {
    Ok(
        sqlx::query(&format!("SELECT {COLUMNS} FROM connections ORDER BY name"))
            .try_map(|r: PgRow| row(&r))
            .fetch_all(&mut **tx)
            .await?,
    )
}

/// Replace the connection `name` with `updated`. A rename cascades to the graphs
/// that write to it.
pub async fn update(
    tx: &mut Tx,
    name: Authorized<&ConnectionView>,
    updated: &ConnectionView,
    by: &Actor,
) -> DbResult<()> {
    sqlx::query(
        "UPDATE connections
         SET name = $1, target = $2,
             updated_by = $3, updated_by_name = $4, updated_at = $5, validation = $6
         WHERE name = $7",
    )
    .bind(&updated.name)
    .bind(serde_json::to_value(&updated.target)?)
    .bind(&by.id)
    .bind(&by.name)
    .bind(crate::domain::now_iso8601())
    .bind(
        updated
            .validation
            .as_ref()
            .map(serde_json::to_value)
            .transpose()?,
    )
    .bind(&name.object().name)
    .execute(&mut **tx)
    .await
    .map_err(|e| refused(updated, e))?;
    Ok(())
}

pub async fn set_validation(
    tx: &mut Tx,
    connection: Authorized<&ConnectionView>,
    report: &ValidationReport,
) -> DbResult<()> {
    sqlx::query("UPDATE connections SET validation = $1 WHERE name = $2")
        .bind(serde_json::to_value(report)?)
        .bind(&connection.object().name)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

/// Delete a connection no graph writes to. The sink of existing graphs is refused,
/// naming the graphs; the foreign key refuses it too.
pub async fn delete(tx: &mut Tx, connection: Authorized<&ConnectionView>) -> DbResult<()> {
    let name = &connection.object().name;
    let graphs: Vec<String> =
        sqlx::query_scalar("SELECT id FROM graphs WHERE sink_connection = $1 ORDER BY created_at")
            .bind(name)
            .fetch_all(&mut **tx)
            .await?;
    if !graphs.is_empty() {
        return Err(DbError::InUse {
            message: format!(
                "{} graph(s) wrote their output to {name:?}; delete them first",
                graphs.len()
            ),
            dependents: graphs,
        });
    }
    sqlx::query("DELETE FROM connections WHERE name = $1")
        .bind(name)
        .execute(&mut **tx)
        .await
        .map_err(|e| match violated(&e) {
            Some(Violated::ForeignKey) => DbError::InUse {
                message: format!("connection {name:?} is in use"),
                dependents: Vec::new(),
            },
            _ => e.into(),
        })?;
    Ok(())
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::authentication::permission::Authorized;
    use crate::database::scratch;
    use crate::domain::{Provenance, StorageTarget};

    /// A sink connection `name`, stored as it is: a fixture nobody probes.
    pub(crate) async fn seed_sink(tx: &mut Tx, name: &str) {
        let target = StorageTarget {
            url: "s3://b/output/".into(),
            direction: crate::domain::Direction::Sink,
            uploads: false,
        };
        insert(
            tx,
            &Authorized::new(Kind::Sink),
            &connection(name, target),
            &user(),
        )
        .await
        .unwrap();
    }

    fn connection(name: &str, target: StorageTarget) -> ConnectionView {
        ConnectionView {
            name: name.into(),
            target,
            owner: user(),
            provenance: Provenance::created(user()),
            validation: None,
            can: Default::default(),
        }
    }

    pub(crate) fn user() -> Actor {
        Actor {
            id: "u-1".into(),
            name: "Ana Duarte".into(),
        }
    }

    /// The schema keeps one sink, whatever a handler checked first.
    #[tokio::test]
    async fn a_workspace_has_one_sink() {
        let db = scratch::open().await;
        let acme = scratch::workspace(&db, "acme").await;
        let mut tx = scratch::tx(&db, acme, "u-1").await;
        seed_sink(&mut tx, "out").await;
        let second = StorageTarget {
            url: "s3://b/elsewhere/".into(),
            direction: crate::domain::Direction::Sink,
            uploads: false,
        };
        let err = insert(
            &mut tx,
            &Authorized::new(Kind::Sink),
            &connection("out2", second),
            &user(),
        )
        .await
        .unwrap_err();
        assert!(matches!(err, DbError::AlreadyExists(_)), "{err}");
    }

    /// Two workspaces each have their own sink, and their own names.
    #[tokio::test]
    async fn names_and_the_sink_are_per_workspace() {
        let db = scratch::open().await;
        for alias in ["acme", "globex"] {
            let ws = scratch::workspace(&db, alias).await;
            let mut tx = scratch::tx(&db, ws, "u-1").await;
            seed_sink(&mut tx, "out").await;
            assert_eq!(list(&mut tx).await.unwrap().len(), 1);
            tx.commit().await.unwrap();
        }
    }
}
