//! The `graphs` table.

use rusqlite::{Connection, OptionalExtension, params};

use crate::database::{
    DbError, DbResult, constraint, created_columns, enum_column, json_column_opt, owner_columns,
};
use crate::domain::{Actor, Graph};
use crate::error::{Problem, ServerCode};

const COLUMNS: &str = "id, name, status, created_at, started_at, completed_at, heartbeat_at, \
                       runner, runner_name, cancel_requested, problem, owner, owner_name, \
                       created_by, created_by_name, sink_connection, folder, script, conversation";

/// What a read selects: the row, and the graph's import and documents beside it
/// (`graph_imports`, `graph_documents`).
const SELECTED: &str = "id, name, status, created_at, started_at, completed_at, heartbeat_at, \
                        runner, runner_name, cancel_requested, problem, owner, owner_name, \
                        created_by, created_by_name, sink_connection, folder, script, conversation, \
                        (SELECT spec FROM graph_imports WHERE graph_id = graphs.id) AS import, \
                        (SELECT spec FROM graph_documents WHERE graph_id = graphs.id) AS documents";

/// Store `graph`'s import beside its row, or none.
fn put_import(conn: &Connection, graph: &Graph) -> DbResult<()> {
    match &graph.import {
        Some(import) => conn.execute(
            "INSERT INTO graph_imports (graph_id, spec) VALUES (?1, ?2)
             ON CONFLICT (graph_id) DO UPDATE SET spec = excluded.spec",
            params![graph.id, serde_json::to_string(import)?],
        )?,
        None => conn.execute("DELETE FROM graph_imports WHERE graph_id = ?1", [&graph.id])?,
    };
    Ok(())
}

/// Store `graph`'s documents beside its row, or none.
fn put_documents(conn: &Connection, graph: &Graph) -> DbResult<()> {
    if graph.documents.is_empty() {
        conn.execute(
            "DELETE FROM graph_documents WHERE graph_id = ?1",
            [&graph.id],
        )?;
    } else {
        conn.execute(
            "INSERT INTO graph_documents (graph_id, spec) VALUES (?1, ?2)
             ON CONFLICT (graph_id) DO UPDATE SET spec = excluded.spec",
            params![graph.id, serde_json::to_string(&graph.documents)?],
        )?;
    }
    Ok(())
}

/// What the schema refused about `graph`, said in its terms.
fn refused(graph: &Graph, e: rusqlite::Error) -> DbError {
    use rusqlite::ffi;
    match constraint(&e) {
        Some(ffi::SQLITE_CONSTRAINT_UNIQUE) => DbError::FolderTaken(format!(
            "another graph writes to the folder {:?} already",
            graph.folder.as_deref().unwrap_or_default()
        )),
        Some(ffi::SQLITE_CONSTRAINT_CHECK) => DbError::Invalid(
            "a graph that is not a draft needs a folder, and a run a runner".into(),
        ),
        _ => e.into(),
    }
}

pub fn insert(conn: &Connection, graph: &Graph) -> DbResult<()> {
    conn.execute(
        &format!(
            "INSERT INTO graphs ({COLUMNS})
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17,
                     ?18, ?19)"
        ),
        params![
            graph.id,
            graph.name,
            graph.status.as_ref(),
            graph.provenance.created_at,
            graph.started_at,
            graph.completed_at,
            graph.heartbeat_at,
            graph.runner.as_ref().map(|r| &r.id),
            graph.runner.as_ref().map(|r| &r.name),
            graph.cancel_requested,
            graph
                .problem
                .as_ref()
                .map(serde_json::to_string)
                .transpose()?,
            graph.owner.id,
            graph.owner.name,
            graph.provenance.created_by.id,
            graph.provenance.created_by.name,
            graph.sink_connection,
            graph.folder,
            graph.script,
            graph.conversation,
        ],
    )
    .map_err(|e| refused(graph, e))?;
    put_import(conn, graph)?;
    put_documents(conn, graph)
}

pub fn get(conn: &Connection, id: &str) -> DbResult<Option<Graph>> {
    Ok(conn
        .query_row(
            &format!("SELECT {SELECTED} FROM graphs WHERE id = ?1"),
            [id],
            row_to_graph,
        )
        .optional()?)
}

/// Store `graph` over its row, if the row is still as `was` read it — in the
/// same status, held by the same runner: a compare-and-set, so of two moves
/// made from one reading only the first lands. False when the row moved on
/// meanwhile; the caller reads it again. Refused whole: a refused write leaves
/// the row as it was.
pub fn write(conn: &Connection, graph: &Graph, was: &Graph) -> DbResult<bool> {
    let written = conn
        .execute(
            "UPDATE graphs SET name = ?1, status = ?2, started_at = ?3, completed_at = ?4,
                             problem = ?5, script = ?6, folder = ?7,
                             heartbeat_at = ?9, runner = ?10, runner_name = ?11,
                             cancel_requested = ?12
             WHERE id = ?8 AND status = ?13 AND runner IS ?14",
            params![
                graph.name,
                graph.status.as_ref(),
                graph.started_at,
                graph.completed_at,
                graph
                    .problem
                    .as_ref()
                    .map(serde_json::to_string)
                    .transpose()?,
                graph.script,
                graph.folder,
                graph.id,
                graph.heartbeat_at,
                graph.runner.as_ref().map(|r| &r.id),
                graph.runner.as_ref().map(|r| &r.name),
                graph.cancel_requested,
                was.status.as_ref(),
                was.runner.as_ref().map(|r| &r.id),
            ],
        )
        .map_err(|e| refused(graph, e))?;
    if written == 1 {
        put_import(conn, graph)?;
        put_documents(conn, graph)?;
    }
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
pub fn sweep(conn: &Connection, now: jiff::Timestamp) -> DbResult<usize> {
    let problem = serde_json::to_string(&Problem::new(
        ServerCode::GraphAbandoned,
        format!(
            "Nothing ran this graph for {} s: the tab that ran it closed",
            LEASE.as_secs()
        ),
    ))?;
    Ok(conn.execute(
        "UPDATE graphs SET status = 'failed', completed_at = ?1, problem = ?2, cancel_requested = 0
         WHERE status = 'running'
           AND COALESCE(heartbeat_at, started_at, created_at) < ?3",
        params![spell(now), problem, lapsed(now)],
    )?)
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
pub fn renew(
    conn: &Connection,
    id: &str,
    runner: &str,
    now: jiff::Timestamp,
) -> DbResult<Option<bool>> {
    Ok(conn
        .query_row(
            "UPDATE graphs SET heartbeat_at = ?1
             WHERE id = ?2 AND runner = ?3 AND status = 'running'
               AND COALESCE(heartbeat_at, started_at, created_at) >= ?4
             RETURNING cancel_requested",
            params![spell(now), id, runner, lapsed(now)],
            |row| row.get(0),
        )
        .optional()?)
}

/// Every graph in the workspace, the newest first: the work is shared.
pub fn list(conn: &Connection) -> DbResult<Vec<Graph>> {
    let graphs = conn
        .prepare(&format!(
            "SELECT {SELECTED} FROM graphs ORDER BY created_at DESC"
        ))?
        .query_map([], row_to_graph)?
        .collect::<rusqlite::Result<_>>()?;
    Ok(graphs)
}

pub fn delete(conn: &Connection, id: &str) -> DbResult<()> {
    conn.execute("DELETE FROM graphs WHERE id = ?1", [id])?;
    Ok(())
}

fn row_to_graph(row: &rusqlite::Row<'_>) -> rusqlite::Result<Graph> {
    Ok(Graph {
        id: row.get("id")?,
        name: row.get("name")?,
        status: enum_column(row, "status")?,
        started_at: row.get("started_at")?,
        completed_at: row.get("completed_at")?,
        heartbeat_at: row.get("heartbeat_at")?,
        runner: match (row.get("runner")?, row.get("runner_name")?) {
            (Some(id), Some(name)) => Some(Actor { id, name }),
            _ => None,
        },
        cancel_requested: row.get("cancel_requested")?,
        problem: json_column_opt(row, "problem")?,
        owner: owner_columns(row)?,
        provenance: created_columns(row)?,
        sink_connection: row.get("sink_connection")?,
        folder: row.get("folder")?,
        output: None,
        script: row.get("script")?,
        import: json_column_opt(row, "import")?,
        documents: json_column_opt(row, "documents")?.unwrap_or_default(),
        conversation: row.get("conversation")?,
        can: Default::default(),
        can_stop: false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::{GraphFolder, GraphStatus};

    fn conn() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys=ON;").unwrap();
        crate::database::apply_schema(&conn).unwrap();
        crate::connections::persistence::tests::seed_sink(&conn, "sink");
        conn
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
            "sink".into(),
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
                "sink".into(),
                Some(GraphFolder::parse(folder).unwrap()),
                crate::domain::Recipe::Program("x".into()),
                actor("u-1"),
            )
        }
    }

    /// One folder, one graph's output: drafts may share it, and the folder is
    /// free again once its graph is gone.
    #[test]
    fn a_folder_holds_one_graphs_output() {
        let conn = conn();
        insert(&conn, &filed(GraphStatus::Draft, "people")).unwrap();
        insert(&conn, &filed(GraphStatus::Draft, "people")).unwrap();
        let first = filed(GraphStatus::Idle, "people");
        insert(&conn, &first).unwrap();

        let second = filed(GraphStatus::Idle, "people");
        assert!(matches!(
            insert(&conn, &second),
            Err(DbError::FolderTaken(_))
        ));
        insert(&conn, &filed(GraphStatus::Idle, "orders")).unwrap();

        delete(&conn, &first.id).unwrap();
        insert(&conn, &second).unwrap();
    }

    /// Only a draft goes without a folder, and it cannot leave draft without one.
    #[test]
    fn only_a_draft_goes_without_a_folder() {
        let conn = conn();
        let mut idle = graph("u-1");
        idle.status = GraphStatus::Idle;
        assert!(matches!(insert(&conn, &idle), Err(DbError::Invalid(_))));

        let draft = graph("u-1");
        insert(&conn, &draft).unwrap();
        let promoted = Graph {
            status: GraphStatus::Idle,
            ..draft.clone()
        };
        assert!(matches!(
            write(&conn, &promoted, &draft),
            Err(DbError::Invalid(_))
        ));
    }

    /// A program's documents are read back as written, replaced whole by a
    /// write, and gone once the write holds none.
    #[test]
    fn a_programs_documents_are_kept_beside_it() {
        let conn = conn();
        let mut draft = graph("u-1");
        draft.documents = [("types.shexj".to_string(), "{}".to_string())].into();
        insert(&conn, &draft).unwrap();
        assert_eq!(
            get(&conn, &draft.id).unwrap().unwrap().documents,
            draft.documents
        );

        let mut edited = draft.clone();
        edited.documents = [("other.shexj".to_string(), "[]".to_string())].into();
        assert!(write(&conn, &edited, &draft).unwrap());
        assert_eq!(
            get(&conn, &draft.id).unwrap().unwrap().documents,
            edited.documents
        );

        let mut emptied = edited.clone();
        emptied.documents.clear();
        assert!(write(&conn, &emptied, &edited).unwrap());
        assert!(get(&conn, &draft.id).unwrap().unwrap().documents.is_empty());
        let rows: i64 = conn
            .query_row("SELECT count(*) FROM graph_documents", [], |r| r.get(0))
            .unwrap();
        assert_eq!(rows, 0);
    }

    /// A row that does not decode is an error, not a graph with defaults filled in.
    #[test]
    fn a_corrupt_row_is_an_error_not_a_default() {
        let conn = conn();
        let stored = filed(GraphStatus::Draft, "people");
        insert(&conn, &stored).unwrap();
        conn.execute("UPDATE graphs SET status = 'exploded'", [])
            .unwrap();

        assert!(get(&conn, &stored.id).is_err());
        assert!(list(&conn).is_err());

        assert!(
            conn.execute(
                "UPDATE graphs SET status = 'draft', problem = 'not json'",
                []
            )
            .is_err(),
            "a problem that is not JSON is never stored"
        );
    }

    fn at(graph: &Graph, conn: &Connection) -> Graph {
        get(conn, &graph.id).unwrap().unwrap()
    }

    #[test]
    fn only_a_run_no_runner_holds_is_swept_to_failed_as_abandoned() {
        let conn = conn();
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
            insert(&conn, j).unwrap();
        }

        assert_eq!(sweep(&conn, now).unwrap(), 1);

        let read = at(&stale, &conn);
        assert_eq!(read.status, GraphStatus::Failed);
        assert_eq!(read.problem.as_ref().unwrap()["code"], "graph/abandoned");
        assert!(read.completed_at.is_some());
        assert_eq!(at(&alive, &conn).status, GraphStatus::Running);
        assert_eq!(at(&waiting, &conn).status, GraphStatus::Idle, "idle waits");
        assert_eq!(at(&done, &conn).status, GraphStatus::Completed);
        assert_eq!(at(&draft, &conn).status, GraphStatus::Draft);
        assert_eq!(sweep(&conn, now).unwrap(), 0, "a swept graph is swept once");
    }

    /// Two moves made from one reading: the first lands, the second finds the
    /// row moved on and writes nothing.
    #[test]
    fn a_write_lands_only_on_the_row_it_read() {
        let conn = conn();
        let idle = filed(GraphStatus::Idle, "people");
        insert(&conn, &idle).unwrap();
        let mut mine = idle.clone();
        mine.run(actor("u-1")).unwrap();
        let mut theirs = idle.clone();
        theirs.run(actor("u-2")).unwrap();

        assert!(write(&conn, &mine, &idle).unwrap());
        assert!(!write(&conn, &theirs, &idle).unwrap());
        assert_eq!(at(&idle, &conn).runner, Some(actor("u-1")));
    }

    #[test]
    fn the_runner_alone_renews_and_hears_a_stop() {
        let conn = conn();
        let now = jiff::Timestamp::now();
        let running = filed(GraphStatus::Running, "people");
        insert(&conn, &running).unwrap();
        assert_eq!(renew(&conn, &running.id, "u-1", now).unwrap(), Some(false));
        assert_eq!(renew(&conn, &running.id, "u-2", now).unwrap(), None);
        conn.execute("UPDATE graphs SET cancel_requested = 1", [])
            .unwrap();
        assert_eq!(renew(&conn, &running.id, "u-1", now).unwrap(), Some(true));
    }
}
