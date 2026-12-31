//! The `dashboards` table: one saved dashboard per graph, stored opaque.

use sqlx::postgres::PgRow;

use crate::authentication::permission::Authorized;
use crate::database::{DbError, DbResult, Tx, json_column, provenance_columns};
use crate::domain::{Actor, Dashboard, Graph, now_iso8601};

pub async fn get(tx: &mut Tx, graph_id: &str) -> DbResult<Option<Dashboard>> {
    Ok(sqlx::query(
        "SELECT spec, created_by, created_by_name, created_at,
                updated_by, updated_by_name, updated_at
         FROM dashboards WHERE graph_id = $1",
    )
    .bind(graph_id)
    .try_map(|row: PgRow| {
        Ok(Dashboard {
            spec: json_column(&row, "spec")?,
            provenance: provenance_columns(&row)?,
        })
    })
    .fetch_optional(&mut **tx)
    .await?)
}

/// Save `spec` as the graph's dashboard, replacing the one it had.
pub async fn put(
    tx: &mut Tx,
    graph: Authorized<&Graph>,
    spec: serde_json::Map<String, serde_json::Value>,
    by: &Actor,
) -> DbResult<Dashboard> {
    let graph_id = &graph.object().id;
    sqlx::query(
        "INSERT INTO dashboards (graph_id, spec, created_by, created_by_name, created_at)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (workspace_id, graph_id) DO UPDATE SET
             spec = excluded.spec, updated_by = excluded.created_by,
             updated_by_name = excluded.created_by_name, updated_at = excluded.created_at",
    )
    .bind(graph_id)
    .bind(serde_json::Value::Object(spec))
    .bind(&by.id)
    .bind(&by.name)
    .bind(now_iso8601())
    .execute(&mut **tx)
    .await?;
    get(tx, graph_id)
        .await?
        .ok_or_else(|| DbError::Invalid(format!("no graph {graph_id:?}")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::authentication::permission::Kind;
    use crate::database::scratch;
    use serde_json::json;

    fn ana() -> Actor {
        Actor {
            id: "u-1".into(),
            name: "Ana Duarte".into(),
        }
    }

    fn bruno() -> Actor {
        Actor {
            id: "u-2".into(),
            name: "Bruno".into(),
        }
    }

    fn object(v: serde_json::Value) -> serde_json::Map<String, serde_json::Value> {
        v.as_object().unwrap().clone()
    }

    #[tokio::test]
    async fn a_dashboard_is_the_last_spec_saved_and_dies_with_its_graph() {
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
        assert!(get(&mut tx, &graph.id).await.unwrap().is_none());

        let first = put(
            &mut tx,
            Authorized::new(&graph),
            object(json!({ "cards": [1] })),
            &ana(),
        )
        .await
        .unwrap();
        assert_eq!(first.provenance.created_by, ana());
        assert_eq!(first.provenance.updated_by, None);
        put(
            &mut tx,
            Authorized::new(&graph),
            object(json!({ "cards": [2], "x": { "y": null } })),
            &bruno(),
        )
        .await
        .unwrap();
        let saved = get(&mut tx, &graph.id).await.unwrap().unwrap();
        assert_eq!(
            serde_json::Value::Object(saved.spec),
            json!({ "cards": [2], "x": { "y": null } })
        );
        assert_eq!(saved.provenance.created_by, ana(), "the creator is kept");
        assert_eq!(saved.provenance.updated_by, Some(bruno()));

        crate::graphs::persistence::delete(&mut tx, Authorized::new(&graph))
            .await
            .unwrap();
        assert!(get(&mut tx, &graph.id).await.unwrap().is_none());
    }
}
