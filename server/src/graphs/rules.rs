//! The `rules` table: one SHACL shapes graph per graph, and its file's name,
//! stored as sent.

use sqlx::Row;
use sqlx::postgres::PgRow;

use crate::authentication::permission::Authorized;
use crate::database::{DbError, DbResult, Tx, provenance_columns};
use crate::domain::{Actor, Graph, Rules, now_iso8601};

pub async fn get(tx: &mut Tx, graph_id: &str) -> DbResult<Option<Rules>> {
    Ok(sqlx::query(
        "SELECT name, shapes, created_by, created_by_name, created_at,
                updated_by, updated_by_name, updated_at
         FROM rules WHERE graph_id = $1",
    )
    .bind(graph_id)
    .try_map(|row: PgRow| {
        Ok(Rules {
            name: row.try_get("name")?,
            shapes: row.try_get("shapes")?,
            provenance: provenance_columns(&row)?,
        })
    })
    .fetch_optional(&mut **tx)
    .await?)
}

/// Save `shapes`, dropped as file `name`, as the graph's rules, replacing the
/// ones it had.
pub async fn put(
    tx: &mut Tx,
    graph: Authorized<&Graph>,
    name: &str,
    shapes: &str,
    by: &Actor,
) -> DbResult<Rules> {
    let graph_id = &graph.object().id;
    sqlx::query(
        "INSERT INTO rules (graph_id, name, shapes, created_by, created_by_name, created_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (workspace_id, graph_id) DO UPDATE SET
             name = excluded.name, shapes = excluded.shapes, updated_by = excluded.created_by,
             updated_by_name = excluded.created_by_name, updated_at = excluded.created_at",
    )
    .bind(graph_id)
    .bind(name)
    .bind(shapes)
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

    #[tokio::test]
    async fn the_rules_are_the_last_shapes_saved_and_die_with_their_graph() {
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
        let id = graph.id.clone();
        assert!(get(&mut tx, &id).await.unwrap().is_none());

        let first = put(
            &mut tx,
            Authorized::new(&graph),
            "quality.ttl",
            "@prefix sh: <http://www.w3.org/ns/shacl#> .",
            &ana(),
        )
        .await
        .unwrap();
        assert_eq!(first.provenance.created_by, ana());
        assert_eq!(first.provenance.updated_by, None);
        let shapes = "@prefix sh: <http://www.w3.org/ns/shacl#> .\n\n<#S> a sh:NodeShape ;\n  sh:message \"ñ\" .\n";
        put(
            &mut tx,
            Authorized::new(&graph),
            "quality-v2.ttl",
            shapes,
            &bruno(),
        )
        .await
        .unwrap();
        let saved = get(&mut tx, &id).await.unwrap().unwrap();
        assert_eq!(saved.shapes, shapes);
        assert_eq!(saved.name, "quality-v2.ttl", "the file is replaced whole");
        assert_eq!(saved.provenance.created_by, ana(), "the creator is kept");
        assert_eq!(saved.provenance.updated_by, Some(bruno()));

        crate::graphs::persistence::delete(&mut tx, Authorized::new(&graph))
            .await
            .unwrap();
        assert!(get(&mut tx, &id).await.unwrap().is_none());
    }
}
