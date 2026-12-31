//! The `graphs` table, and what the caller was granted on each graph.

use sqlx::Row;
use sqlx::postgres::PgRow;

use crate::authentication::permission::{Authorized, Kind};
use crate::authentication::role::GraphAccess;
use crate::database::{
    DbError, DbResult, Tx, Violated, created_columns, enum_column, json_column_opt, owner_columns,
    violated,
};
use crate::domain::{Actor, Graph};
use crate::error::{Problem, ServerCode};

/// What a read selects: the row, and the caller's own grant on it.
const SELECTED: &str = "id, name, status, created_at, started_at, completed_at, heartbeat_at, \
                        runner, runner_name, cancel_requested, problem, owner, owner_name, \
                        created_by, created_by_name, location, path, folder, script, import, \
                        documents, conversation, \
                        (SELECT role FROM graph_grants g \
                         WHERE g.graph_id = graphs.id AND g.sub = app_sub()) AS granted";

/// What the schema refused about `graph`, said in its terms.
fn refused(graph: &Graph, e: sqlx::Error) -> DbError {
    match violated(&e) {
        Some(Violated::Unique("graphs_one_folder")) => DbError::FolderTaken(format!(
            "another graph writes to the folder {:?} already",
            graph.folder.as_deref().unwrap_or_default()
        )),
        Some(Violated::Check) => DbError::Invalid(
            "a graph that is not a draft needs a folder, and a run a runner".into(),
        ),
        Some(Violated::ForeignKey) => DbError::Invalid(format!(
            "no external location {:?} to write under",
            graph.location
        )),
        _ => e.into(),
    }
}

/// `graph`'s documents as stored: none when it has none.
fn documents(graph: &Graph) -> DbResult<Option<serde_json::Value>> {
    Ok(if graph.documents.is_empty() {
        None
    } else {
        Some(serde_json::to_value(&graph.documents)?)
    })
}

pub async fn insert(tx: &mut Tx, _: &Authorized<Kind>, graph: &Graph) -> DbResult<()> {
    sqlx::query(
        "INSERT INTO graphs (id, name, status, created_at, started_at, completed_at, heartbeat_at,
                             runner, runner_name, cancel_requested, problem, owner, owner_name,
                             created_by, created_by_name, location, path, folder, script, import,
                             documents, conversation)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18,
                 $19, $20, $21, $22)",
    )
    .bind(&graph.id)
    .bind(&graph.name)
    .bind(graph.status.as_ref())
    .bind(&graph.provenance.created_at)
    .bind(&graph.started_at)
    .bind(&graph.completed_at)
    .bind(&graph.heartbeat_at)
    .bind(graph.runner.as_ref().map(|r| &r.id))
    .bind(graph.runner.as_ref().map(|r| &r.name))
    .bind(graph.cancel_requested)
    .bind(&graph.problem)
    .bind(&graph.owner.id)
    .bind(&graph.owner.name)
    .bind(&graph.provenance.created_by.id)
    .bind(&graph.provenance.created_by.name)
    .bind(&graph.location)
    .bind(&graph.path)
    .bind(&graph.folder)
    .bind(&graph.script)
    .bind(
        graph
            .import
            .as_ref()
            .map(serde_json::to_value)
            .transpose()?,
    )
    .bind(documents(graph)?)
    .bind(&graph.conversation)
    .execute(&mut **tx)
    .await
    .map_err(|e| refused(graph, e))?;
    Ok(())
}

pub async fn get(tx: &mut Tx, id: &str) -> DbResult<Option<Graph>> {
    Ok(
        sqlx::query(&format!("SELECT {SELECTED} FROM graphs WHERE id = $1"))
            .bind(id)
            .try_map(|r: PgRow| row_to_graph(&r))
            .fetch_optional(&mut **tx)
            .await?,
    )
}

/// Store `graph` over its row, if the row is still as `was` read it — in the
/// same status, held by the same runner: a compare-and-set, so of two moves
/// made from one reading only the first lands. False when the row moved on
/// meanwhile; the caller reads it again. Refused whole: a refused write leaves
/// the row as it was.
pub async fn write(tx: &mut Tx, graph: &Graph, was: &Graph) -> DbResult<bool> {
    let written = sqlx::query(
        "UPDATE graphs SET name = $1, status = $2, started_at = $3, completed_at = $4,
                           problem = $5, script = $6, folder = $7,
                           heartbeat_at = $9, runner = $10, runner_name = $11,
                           cancel_requested = $12, import = $15, documents = $16
         WHERE id = $8 AND status = $13 AND runner IS NOT DISTINCT FROM $14",
    )
    .bind(&graph.name)
    .bind(graph.status.as_ref())
    .bind(&graph.started_at)
    .bind(&graph.completed_at)
    .bind(&graph.problem)
    .bind(&graph.script)
    .bind(&graph.folder)
    .bind(&graph.id)
    .bind(&graph.heartbeat_at)
    .bind(graph.runner.as_ref().map(|r| &r.id))
    .bind(graph.runner.as_ref().map(|r| &r.name))
    .bind(graph.cancel_requested)
    .bind(was.status.as_ref())
    .bind(was.runner.as_ref().map(|r| &r.id))
    .bind(
        graph
            .import
            .as_ref()
            .map(serde_json::to_value)
            .transpose()?,
    )
    .bind(documents(graph)?)
    .execute(&mut **tx)
    .await
    .map_err(|e| refused(graph, e))?
    .rows_affected();
    Ok(written == 1)
}

/// How long a runner may go without a heartbeat before its run is swept as
/// abandoned. Published as `x-keasy-bounds.graph_lease_ms`; the browser's runner
/// beats four times within it, so one lost request is not an abandoned run.
pub const LEASE: std::time::Duration = std::time::Duration::from_secs(60);

/// End every run no runner is holding: `running` with a lease — taken by
/// `run`, renewed by each `running` — older than [`LEASE`]. Each becomes
/// `failed` with the problem `graph/abandoned`. Nothing else is swept: an idle
/// graph waits for someone to run it, for as long as it takes.
///
/// Run before every read of graphs rather than on a schedule: a tab that closed
/// cannot say so, and the next person to look is the only one who can notice.
pub async fn sweep(tx: &mut Tx, now: jiff::Timestamp) -> DbResult<u64> {
    let problem = serde_json::to_value(Problem::new(
        ServerCode::GraphAbandoned,
        format!(
            "Nothing ran this graph for {} s: the tab that ran it closed",
            LEASE.as_secs()
        ),
    ))?;
    Ok(sqlx::query(
        "UPDATE graphs SET status = 'failed', completed_at = $1, problem = $2, cancel_requested = false
         WHERE status = 'running'
           AND COALESCE(heartbeat_at, started_at, created_at) < $3",
    )
    .bind(spell(now))
    .bind(problem)
    .bind(lapsed(now))
    .execute(&mut **tx)
    .await?
    .rows_affected())
}

/// A timestamp as the table stores it.
fn spell(t: jiff::Timestamp) -> String {
    t.strftime("%Y-%m-%dT%H:%M:%SZ").to_string()
}

/// A lease taken before this has lapsed.
fn lapsed(now: jiff::Timestamp) -> String {
    spell(now - jiff::SignedDuration::try_from(LEASE).expect("a lease fits"))
}

/// Renew the lease of `id`, run by `runner`, if it has not lapsed: the
/// runner's beat, one statement. Whether the run is asked to stop, or `None`
/// when there was nothing to renew, and the caller reads the row to say why.
pub async fn renew(
    tx: &mut Tx,
    id: &str,
    runner: &str,
    now: jiff::Timestamp,
) -> DbResult<Option<bool>> {
    Ok(sqlx::query_scalar(
        "UPDATE graphs SET heartbeat_at = $1
         WHERE id = $2 AND runner = $3 AND status = 'running'
           AND COALESCE(heartbeat_at, started_at, created_at) >= $4
         RETURNING cancel_requested",
    )
    .bind(spell(now))
    .bind(id)
    .bind(runner)
    .bind(lapsed(now))
    .fetch_optional(&mut **tx)
    .await?)
}

/// Every graph in the workspace, the newest first. Who may see each is the
/// caller's to filter: a Member with no default access, or a guest, sees some.
pub async fn list(tx: &mut Tx) -> DbResult<Vec<Graph>> {
    Ok(sqlx::query(&format!(
        "SELECT {SELECTED} FROM graphs ORDER BY created_at DESC, id"
    ))
    .try_map(|r: PgRow| row_to_graph(&r))
    .fetch_all(&mut **tx)
    .await?)
}

pub async fn delete(tx: &mut Tx, graph: Authorized<&Graph>) -> DbResult<()> {
    sqlx::query("DELETE FROM graphs WHERE id = $1")
        .bind(&graph.object().id)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

fn row_to_graph(row: &PgRow) -> sqlx::Result<Graph> {
    let granted: Option<String> = row.try_get("granted")?;
    Ok(Graph {
        id: row.try_get("id")?,
        name: row.try_get("name")?,
        status: enum_column(row, "status")?,
        started_at: row.try_get("started_at")?,
        completed_at: row.try_get("completed_at")?,
        heartbeat_at: row.try_get("heartbeat_at")?,
        runner: match (row.try_get("runner")?, row.try_get("runner_name")?) {
            (Some(id), Some(name)) => Some(Actor { id, name }),
            _ => None,
        },
        cancel_requested: row.try_get("cancel_requested")?,
        problem: row.try_get("problem")?,
        owner: owner_columns(row)?,
        provenance: created_columns(row)?,
        location: row.try_get("location")?,
        path: row.try_get("path")?,
        folder: row.try_get("folder")?,
        output: None,
        script: row.try_get("script")?,
        import: json_column_opt(row, "import")?,
        documents: json_column_opt(row, "documents")?.unwrap_or_default(),
        conversation: row.try_get("conversation")?,
        can: Default::default(),
        access: GraphAccess::None,
        granted: granted
            .map(|g| g.parse())
            .transpose()
            .map_err(|_| sqlx::Error::ColumnDecode {
                index: "granted".into(),
                source: "unknown graph role".into(),
            })?
            .unwrap_or_default(),
        can_stop: false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::scratch;
    use crate::domain::{GraphFolder, GraphStatus};

    async fn conn() -> Tx {
        let db = scratch::open().await;
        let acme = scratch::workspace(&db, "acme").await;
        let mut tx = scratch::tx(&db, acme, "u-1").await;
        crate::external_locations::persistence::tests::seed_managed(&mut tx, "sink").await;
        tx
    }

    /// Run what is expected to fail in a savepoint and undo it: a failed
    /// statement aborts the whole transaction otherwise, as it does the server's
    /// request, which answers the refusal and rolls back.
    async fn refused<T>(
        conn: &mut Tx,
        attempt: impl AsyncFnOnce(&mut Tx) -> Result<T, DbError>,
    ) -> DbError {
        sqlx::raw_sql("SAVEPOINT refused")
            .execute(&mut **conn)
            .await
            .unwrap();
        let Err(error) = attempt(conn).await else {
            panic!("expected a refusal")
        };
        sqlx::raw_sql("ROLLBACK TO SAVEPOINT refused")
            .execute(&mut **conn)
            .await
            .unwrap();
        error
    }

    fn may() -> Authorized<Kind> {
        Authorized::new(Kind::Graph)
    }

    fn actor(id: &str) -> crate::domain::Actor {
        crate::domain::Actor {
            id: id.into(),
            name: id.into(),
        }
    }

    fn graph(owner: &str) -> Graph {
        Graph::new(
            None,
            ("sink".into(), String::new()),
            None,
            crate::domain::Recipe::Program("x".into()),
            actor(owner),
        )
    }

    fn filed(status: GraphStatus, folder: &str) -> Graph {
        Graph {
            runner: (status == GraphStatus::Running).then(|| actor("u-1")),
            status,
            ..Graph::new(
                None,
                ("sink".into(), String::new()),
                Some(GraphFolder::parse(folder).unwrap()),
                crate::domain::Recipe::Program("x".into()),
                actor("u-1"),
            )
        }
    }

    /// One folder, one graph's output: drafts may share it, and the folder is
    /// free again once its graph is gone.
    #[tokio::test]
    async fn a_folder_holds_one_graphs_output() {
        let mut conn = conn().await;
        insert(&mut conn, &may(), &filed(GraphStatus::Draft, "people"))
            .await
            .unwrap();
        insert(&mut conn, &may(), &filed(GraphStatus::Draft, "people"))
            .await
            .unwrap();
        let first = filed(GraphStatus::Idle, "people");
        insert(&mut conn, &may(), &first).await.unwrap();

        let second = filed(GraphStatus::Idle, "people");
        assert!(matches!(
            refused(&mut conn, async |c| insert(c, &may(), &second).await).await,
            DbError::FolderTaken(_)
        ));
        insert(&mut conn, &may(), &filed(GraphStatus::Idle, "orders"))
            .await
            .unwrap();

        delete(&mut conn, Authorized::new(&first)).await.unwrap();
        insert(&mut conn, &may(), &second).await.unwrap();
    }

    /// Only a draft goes without a folder, and it cannot leave draft without one.
    #[tokio::test]
    async fn only_a_draft_goes_without_a_folder() {
        let mut conn = conn().await;
        let mut idle = graph("u-1");
        idle.status = GraphStatus::Idle;
        assert!(matches!(
            refused(&mut conn, async |c| insert(c, &may(), &idle).await).await,
            DbError::Invalid(_)
        ));

        let draft = graph("u-1");
        insert(&mut conn, &may(), &draft).await.unwrap();
        let promoted = Graph {
            status: GraphStatus::Idle,
            ..draft.clone()
        };
        assert!(matches!(
            write(&mut conn, &promoted, &draft).await,
            Err(DbError::Invalid(_))
        ));
    }

    /// A program's documents are read back as written, replaced whole by a
    /// write, and gone once the write holds none.
    #[tokio::test]
    async fn a_programs_documents_are_kept_beside_it() {
        let mut conn = conn().await;
        let mut draft = graph("u-1");
        draft.documents = [("types.shexj".to_string(), "{}".to_string())].into();
        insert(&mut conn, &may(), &draft).await.unwrap();
        assert_eq!(
            get(&mut conn, &draft.id).await.unwrap().unwrap().documents,
            draft.documents
        );

        let mut edited = draft.clone();
        edited.documents = [("other.shexj".to_string(), "[]".to_string())].into();
        assert!(write(&mut conn, &edited, &draft).await.unwrap());
        assert_eq!(
            get(&mut conn, &draft.id).await.unwrap().unwrap().documents,
            edited.documents
        );

        let mut emptied = edited.clone();
        emptied.documents.clear();
        assert!(write(&mut conn, &emptied, &edited).await.unwrap());
        assert!(
            get(&mut conn, &draft.id)
                .await
                .unwrap()
                .unwrap()
                .documents
                .is_empty()
        );
        let rows: i64 =
            sqlx::query_scalar("SELECT count(*) FROM graphs WHERE documents IS NOT NULL")
                .fetch_one(&mut *conn)
                .await
                .unwrap();
        assert_eq!(rows, 0);
    }

    /// A row that does not decode is an error, not a graph with defaults filled in.
    #[tokio::test]
    async fn a_corrupt_row_is_an_error_not_a_default() {
        let mut conn = conn().await;
        let stored = filed(GraphStatus::Draft, "people");
        insert(&mut conn, &may(), &stored).await.unwrap();
        sqlx::query("UPDATE graphs SET status = 'exploded'")
            .execute(&mut *conn)
            .await
            .unwrap();

        assert!(get(&mut conn, &stored.id).await.is_err());
        assert!(list(&mut conn).await.is_err());
    }

    async fn at(graph: &Graph, conn: &mut Tx) -> Graph {
        get(conn, &graph.id).await.unwrap().unwrap()
    }

    #[tokio::test]
    async fn only_a_run_no_runner_holds_is_swept_to_failed_as_abandoned() {
        let mut conn = conn().await;
        let now = jiff::Timestamp::now();
        let ago = |s: i64| {
            (now - jiff::SignedDuration::from_secs(s))
                .strftime("%Y-%m-%dT%H:%M:%SZ")
                .to_string()
        };
        let mut stale = filed(GraphStatus::Running, "stale");
        stale.started_at = Some(ago(300));
        stale.heartbeat_at = Some(ago(61));
        let mut alive = filed(GraphStatus::Running, "alive");
        alive.started_at = Some(ago(300));
        alive.heartbeat_at = Some(ago(10));
        let mut waiting = filed(GraphStatus::Idle, "waiting");
        waiting.provenance.created_at = ago(3600);
        let mut done = filed(GraphStatus::Completed, "done");
        done.heartbeat_at = Some(ago(3600));
        let draft = graph("u-1");
        for j in [&stale, &alive, &waiting, &done, &draft] {
            insert(&mut conn, &may(), j).await.unwrap();
        }

        assert_eq!(sweep(&mut conn, now).await.unwrap(), 1);

        let read = at(&stale, &mut conn).await;
        assert_eq!(read.status, GraphStatus::Failed);
        assert_eq!(read.problem.as_ref().unwrap()["code"], "graph/abandoned");
        assert!(read.completed_at.is_some());
        assert_eq!(at(&alive, &mut conn).await.status, GraphStatus::Running);
        assert_eq!(
            at(&waiting, &mut conn).await.status,
            GraphStatus::Idle,
            "idle waits"
        );
        assert_eq!(at(&done, &mut conn).await.status, GraphStatus::Completed);
        assert_eq!(at(&draft, &mut conn).await.status, GraphStatus::Draft);
        assert_eq!(
            sweep(&mut conn, now).await.unwrap(),
            0,
            "a swept graph is swept once"
        );
    }

    /// Two moves made from one reading: the first lands, the second finds the
    /// row moved on and writes nothing.
    #[tokio::test]
    async fn a_write_lands_only_on_the_row_it_read() {
        let mut conn = conn().await;
        let idle = filed(GraphStatus::Idle, "people");
        insert(&mut conn, &may(), &idle).await.unwrap();
        let mut mine = idle.clone();
        mine.run(actor("u-1")).unwrap();
        let mut theirs = idle.clone();
        theirs.run(actor("u-2")).unwrap();

        assert!(write(&mut conn, &mine, &idle).await.unwrap());
        assert!(!write(&mut conn, &theirs, &idle).await.unwrap());
        assert_eq!(at(&idle, &mut conn).await.runner, Some(actor("u-1")));
    }

    #[tokio::test]
    async fn the_runner_alone_renews_and_hears_a_stop() {
        let mut conn = conn().await;
        let now = jiff::Timestamp::now();
        let running = filed(GraphStatus::Running, "people");
        insert(&mut conn, &may(), &running).await.unwrap();
        assert_eq!(
            renew(&mut conn, &running.id, "u-1", now).await.unwrap(),
            Some(false)
        );
        assert_eq!(
            renew(&mut conn, &running.id, "u-2", now).await.unwrap(),
            None
        );
        sqlx::query("UPDATE graphs SET cancel_requested = true")
            .execute(&mut *conn)
            .await
            .unwrap();
        assert_eq!(
            renew(&mut conn, &running.id, "u-1", now).await.unwrap(),
            Some(true)
        );
    }
}
