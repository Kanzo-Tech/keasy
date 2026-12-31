//! The `graph_grants` table: who holds a role on one graph beyond what the
//! workspace gives them (#224), as tuples — graph, person, role — Zanzibar's
//! shape in one table. A Member's grant raises them above the workspace's
//! default access; a guest's is all they hold (#238), and only ever Reader.
//!
//! *What would reverse the shape:* grants to a group (`Research may read
//! this`), which the token carries by id. Then the person column becomes a
//! principal — a person or a group — as storage's `Principal` already is.

use serde::Serialize;
use sqlx::Row;
use sqlx::postgres::PgRow;

use crate::authentication::permission::Authorized;
use crate::authentication::role::GraphAccess;
use crate::database::{DbError, DbResult, Tx};
use crate::domain::{Actor, Graph, now_iso8601};

/// One person's grant on one graph, as a view names them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, utoipa::ToSchema)]
pub struct Grant {
    /// Their Keycloak `sub`.
    pub sub: String,
    /// What the workspace last saw them called.
    pub name: String,
    pub role: GraphAccess,
    /// Outside the workspace, as their token last said; a person never seen
    /// here is outside until a token says otherwise.
    pub external: bool,
    pub graph_id: String,
    /// The graph's name, for a list across graphs.
    pub graph_name: Option<String>,
}

const SELECT: &str = "SELECT g.sub, p.name, g.role, p.role IS NULL AS external, g.graph_id,
                             gr.name AS graph_name
                      FROM graph_grants g
                      JOIN people p ON p.workspace_id = g.workspace_id AND p.sub = g.sub
                      JOIN graphs gr ON gr.workspace_id = g.workspace_id AND gr.id = g.graph_id";

fn row(r: &PgRow) -> sqlx::Result<Grant> {
    let role: String = r.try_get("role")?;
    Ok(Grant {
        sub: r.try_get("sub")?,
        name: r.try_get("name")?,
        role: role.parse().map_err(|_| sqlx::Error::ColumnDecode {
            index: "role".into(),
            source: format!("unknown graph role {role:?}").into(),
        })?,
        external: r.try_get("external")?,
        graph_id: r.try_get("graph_id")?,
        graph_name: r.try_get("graph_name")?,
    })
}

/// Whether `sub` holds a grant on any graph of the workspace: whether they may
/// come in as a guest.
pub async fn any_for(tx: &mut Tx, sub: &str) -> DbResult<bool> {
    Ok(
        sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM graph_grants WHERE sub = $1)")
            .bind(sub)
            .fetch_one(&mut **tx)
            .await?,
    )
}

/// The grants on one graph, by name.
pub async fn on(tx: &mut Tx, graph_id: &str) -> DbResult<Vec<Grant>> {
    Ok(sqlx::query(&format!(
        "{SELECT} WHERE g.graph_id = $1 ORDER BY lower(p.name), g.sub"
    ))
    .bind(graph_id)
    .try_map(|r: PgRow| row(&r))
    .fetch_all(&mut **tx)
    .await?)
}

/// Every grant in the workspace, by person and then graph; only those to
/// people outside it, when `external`.
pub async fn all(tx: &mut Tx, external: bool) -> DbResult<Vec<Grant>> {
    let only = if external { "WHERE p.role IS NULL" } else { "" };
    Ok(sqlx::query(&format!(
        "{SELECT} {only} ORDER BY lower(p.name), g.sub, lower(gr.name), g.graph_id"
    ))
    .try_map(|r: PgRow| row(&r))
    .fetch_all(&mut **tx)
    .await?)
}

/// Give `sub` the role `role` on the graph, replacing what they held.
pub async fn put(
    tx: &mut Tx,
    graph: &Authorized<&Graph>,
    sub: &str,
    role: GraphAccess,
    by: &Actor,
) -> DbResult<()> {
    if role == GraphAccess::None {
        return Err(DbError::Invalid("a grant is Reader or Writer".into()));
    }
    sqlx::query(
        "INSERT INTO graph_grants (graph_id, sub, role, granted_by, granted_by_name, granted_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (workspace_id, graph_id, sub) DO UPDATE SET
             role = excluded.role, granted_by = excluded.granted_by,
             granted_by_name = excluded.granted_by_name, granted_at = excluded.granted_at",
    )
    .bind(&graph.object().id)
    .bind(sub)
    .bind(role.as_ref())
    .bind(&by.id)
    .bind(&by.name)
    .bind(now_iso8601())
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// Take `sub`'s grant on the graph away; whether they had one.
pub async fn delete(tx: &mut Tx, graph: &Authorized<&Graph>, sub: &str) -> DbResult<bool> {
    Ok(
        sqlx::query("DELETE FROM graph_grants WHERE graph_id = $1 AND sub = $2")
            .bind(&graph.object().id)
            .bind(sub)
            .execute(&mut **tx)
            .await?
            .rows_affected()
            > 0,
    )
}

/// Proof that an Owner is taking someone's grants away across the workspace.
pub struct Everyone;

impl Authorized<Everyone> {
    /// Only an Owner manages every graph's grants at once.
    pub fn of(caller: &crate::authentication::role::Caller) -> Result<Self, crate::error::Refusal> {
        caller.require(crate::authentication::role::Role::Owner)?;
        Ok(Authorized::new(Everyone))
    }
}

/// Take every grant `sub` holds in the workspace away; how many there were.
pub async fn delete_all(tx: &mut Tx, _: &Authorized<Everyone>, sub: &str) -> DbResult<u64> {
    Ok(sqlx::query("DELETE FROM graph_grants WHERE sub = $1")
        .bind(sub)
        .execute(&mut **tx)
        .await?
        .rows_affected())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::authentication::permission::Kind;
    use crate::authentication::role::Role;
    use crate::database::scratch;

    fn ana() -> Actor {
        Actor {
            id: "u-1".into(),
            name: "Ana".into(),
        }
    }

    #[tokio::test]
    async fn a_grant_is_read_back_with_the_graph_and_named_by_who_was_seen() {
        let db = scratch::open().await;
        let acme = scratch::workspace(&db, "acme").await;
        let mut tx = scratch::tx(&db, acme, "u-1").await;
        crate::external_locations::persistence::tests::seed_managed(&mut tx, "sink").await;
        let graph = Graph::new(
            Some("Quijote".into()),
            ("sink".into(), String::new()),
            None,
            crate::domain::Recipe::Program("x".into()),
            ana(),
        );
        crate::graphs::persistence::insert(&mut tx, &Authorized::new(Kind::Graph), &graph)
            .await
            .unwrap();
        crate::workspaces::seen(&mut tx, "u-2", "Bruno", Some(Role::Member))
            .await
            .unwrap();
        crate::workspaces::introduce(&mut tx, "u-9", "Gil")
            .await
            .unwrap();
        let may = Authorized::new(&graph);
        put(&mut tx, &may, "u-2", GraphAccess::Writer, &ana())
            .await
            .unwrap();
        put(&mut tx, &may, "u-9", GraphAccess::Reader, &ana())
            .await
            .unwrap();

        let granted = on(&mut tx, &graph.id).await.unwrap();
        assert_eq!(
            granted
                .iter()
                .map(|g| (g.name.as_str(), g.role, g.external))
                .collect::<Vec<_>>(),
            [
                ("Bruno", GraphAccess::Writer, false),
                ("Gil", GraphAccess::Reader, true)
            ]
        );
        assert_eq!(all(&mut tx, true).await.unwrap().len(), 1);
        assert!(any_for(&mut tx, "u-9").await.unwrap());

        let read = crate::graphs::persistence::get(&mut tx, &graph.id)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(
            read.granted,
            GraphAccess::None,
            "u-1, who reads, holds none"
        );
        tx.commit().await.unwrap();
        let mut tx = scratch::tx(&db, acme, "u-9").await;
        let read = crate::graphs::persistence::get(&mut tx, &graph.id)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(
            read.granted,
            GraphAccess::Reader,
            "u-9 reads their own grant"
        );
        assert_eq!(
            delete_all(&mut tx, &Authorized::new(Everyone), "u-9")
                .await
                .unwrap(),
            1
        );
        assert!(!any_for(&mut tx, "u-9").await.unwrap());
    }

    /// A grant to someone the workspace never saw needs them introduced first.
    #[tokio::test]
    async fn a_grant_names_someone_the_workspace_knows() {
        let db = scratch::open().await;
        let acme = scratch::workspace(&db, "acme").await;
        let mut tx = scratch::tx(&db, acme, "u-1").await;
        crate::external_locations::persistence::tests::seed_managed(&mut tx, "sink").await;
        let graph = Graph::new(
            None,
            ("sink".into(), String::new()),
            None,
            crate::domain::Recipe::Program("x".into()),
            ana(),
        );
        crate::graphs::persistence::insert(&mut tx, &Authorized::new(Kind::Graph), &graph)
            .await
            .unwrap();
        assert!(
            put(
                &mut tx,
                &Authorized::new(&graph),
                "u-unknown",
                GraphAccess::Reader,
                &ana()
            )
            .await
            .is_err()
        );
    }
}
