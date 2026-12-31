pub mod dashboard;
pub mod rules;

use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
    response::IntoResponse,
};
use serde::{Deserialize, Serialize};
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use crate::authentication::permission::{Action, Kind};
use std::collections::BTreeMap;

use crate::authentication::role::{Anyone, Member};
use crate::domain::{Graph, GraphFolder, GraphImport, GraphStatus, Recipe, ResourceName};
use crate::error::{Problem, Refusal, ServerCode};
use crate::graphs::{any, persistence, present, readable, transition};
use crate::startup::AppState;

#[derive(Debug, Deserialize, utoipa::ToSchema)]
pub struct CreateGraphRequest {
    /// The program it runs. A graph has this or `import`, never both.
    #[serde(default)]
    pub script: Option<String>,
    /// The shape documents the program reads that keasy keeps, by the
    /// reference the program writes. A program's only.
    #[serde(default)]
    pub documents: BTreeMap<String, String>,
    /// The RDF it imports, in place of a program.
    #[serde(default)]
    pub import: Option<GraphImport>,
    #[schema(value_type = Option<ResourceName>)]
    pub name: Option<String>,
    /// The folder under the managed storage the output lands in. A draft may
    /// leave it out; it needs one, no other graph's, to be submitted.
    #[schema(value_type = Option<GraphFolder>)]
    pub folder: Option<String>,
    /// The assistant's conversation the graph is built from: its caller's own.
    /// From then on it is the graph's record, and is not saved over.
    #[serde(default)]
    pub conversation: Option<String>,
}

/// Edits to a draft: as it is written (PATCH), and as it is submitted.
#[derive(Debug, Clone, Default, Deserialize, utoipa::ToSchema)]
pub struct DraftEdits {
    /// A program's draft: its text. An import's draft takes none.
    pub script: Option<String>,
    /// A program's draft: the shape documents it reads that keasy keeps,
    /// replaced whole. An import's draft takes none.
    pub documents: Option<BTreeMap<String, String>>,
    /// An import's draft: what it imports. A program's draft takes none.
    pub import: Option<GraphImport>,
    #[schema(value_type = Option<ResourceName>)]
    pub name: Option<String>,
    /// The draft's folder under the managed storage, spelled as on create. Submitting
    /// needs one, unless the draft holds one already.
    #[schema(value_type = Option<GraphFolder>)]
    pub folder: Option<String>,
}

impl DraftEdits {
    /// Checked, then applied to `graph`.
    fn apply(self, graph: &mut Graph) -> Result<(), Refusal> {
        let name = name(self.name)?;
        let folder = folder(self.folder.as_deref())?;
        if let Some(script) = self.script {
            if graph.import.is_some() {
                return Err(Refusal::invalid_field(
                    "script",
                    "this graph imports RDF: it has no program",
                ));
            }
            graph.script = Some(script);
        }
        if let Some(documents) = self.documents {
            if graph.import.is_some() {
                return Err(Refusal::invalid_field(
                    "documents",
                    "this graph imports RDF: it has no program to read documents",
                ));
            }
            graph.documents = documents;
        }
        if let Some(import) = self.import {
            if graph.script.is_some() {
                return Err(Refusal::invalid_field(
                    "import",
                    "this graph runs a program: it imports nothing",
                ));
            }
            import
                .check()
                .map_err(|e| Refusal::invalid_field("import", e))?;
            graph.import = Some(import);
        }
        if let Some(name) = name {
            graph.name = Some(name);
        }
        if let Some(folder) = folder {
            graph.folder = Some(folder.into_inner());
        }
        Ok(())
    }
}

/// The folder a request names, parsed.
fn folder(folder: Option<&str>) -> Result<Option<GraphFolder>, Refusal> {
    folder
        .map(GraphFolder::parse)
        .transpose()
        .map_err(|e| Refusal::invalid_field("folder", e))
}

/// The name a request gives the graph, checked: a graph is named as a connection is.
fn name(name: Option<String>) -> Result<Option<String>, Refusal> {
    if let Some(name) = &name {
        ResourceName::parse(name).map_err(|e| Refusal::invalid_field("name", e))?;
    }
    Ok(name)
}

/// What the runner reports of a graph's run (POST `/v1/graphs/{id}/status`): that
/// it still runs, every so often to hold its lease, and how it ended. The
/// browser runs the program's query on its own engine and writes the output
/// as GraphAr (`@kanzo-tech/graphar/write`) with a credential vended for the
/// graph; keasy only records.
#[derive(Debug, Deserialize, utoipa::ToSchema)]
pub struct GraphStatusReport {
    /// `running` (renews the lease), or the end: `completed`, `failed` or
    /// `cancelled`.
    pub status: GraphStatus,
    /// Why the run failed (on `failed`): the run's problem, stored verbatim
    /// and opaque — but for the title of a code the server owns, which it
    /// fills in when the problem carries none.
    #[serde(default)]
    #[schema(value_type = Option<Value>)]
    pub problem: Option<serde_json::Value>,
}

/// What a report is answered with: whether the run is asked to stop. A runner
/// told so aborts and reports `cancelled`.
#[derive(Debug, Serialize, utoipa::ToSchema)]
pub struct RunSignal {
    pub cancel_requested: bool,
}

#[utoipa::path(get, path = "/v1/graphs", tag = "Graphs", security(("bearer" = ["guest"])),
    responses(
        (status = 200, description = "Every graph in the workspace the caller may read: all of them for an Owner, or for a Member while the workspace gives Members Reader; a guest's are those shared with them", body = Vec<Graph>),
    )
)]
pub async fn list_graphs(
    caller: Anyone,
    State(state): State<AppState>,
) -> Result<impl IntoResponse, Refusal> {
    let mut tx = caller.begin(&state.db).await?;
    crate::graphs::sweep(&mut tx).await?;
    let mut graphs = Vec::new();
    for graph in persistence::list(&mut tx).await? {
        if caller.may(Action::Read, &graph) {
            graphs.push(present(&mut tx, &caller, graph).await?);
        }
    }
    tx.commit().await?;
    Ok(Json(graphs))
}

#[utoipa::path(post, path = "/v1/graphs", tag = "Graphs", security(("bearer" = ["member"])),
    request_body = CreateGraphRequest,
    responses(
        (status = 201, description = "The draft, created; `POST /v1/graphs/{id}/submit` makes it a graph to run", body = Graph),
        (status = 400, description = "The name or folder is misspelled, or there is no such conversation (`data.field`)", body = Problem, content_type = "application/problem+json"),
        (status = 409, description = "The workspace has no managed storage (`graph/no-managed-storage`)", body = Problem, content_type = "application/problem+json"),
        (status = 403, description = "The conversation is someone else's (`rbac/forbidden`)", body = Problem, content_type = "application/problem+json"),
    )
)]
/// A graph begins as a draft, always: what it runs, where it lands. Submitting
/// it makes it a graph to run; running it is asked for on its own.
pub async fn create_graph(
    caller: Member,
    State(state): State<AppState>,
    Json(payload): Json<CreateGraphRequest>,
) -> Result<impl IntoResponse, Refusal> {
    let may = caller.ensure_create(Kind::Graph)?;
    let mut tx = caller.begin(&state.db).await?;
    // A graph lands under the managed storage as it is now; moving it later
    // moves no graph's output.
    let managed = crate::external_locations::managed::get(&mut tx)
        .await?
        .ok_or_else(|| {
            Refusal::new(
                ServerCode::GraphNoManagedStorage,
                "The workspace has no managed storage: an Owner sets one in Settings",
            )
        })?;

    if payload.import.is_some() && !payload.documents.is_empty() {
        return Err(Refusal::invalid_field(
            "documents",
            "an import has no program to read documents",
        ));
    }
    let recipe = match (payload.script, payload.import) {
        (Some(script), None) => Recipe::Program(script),
        (None, Some(import)) => {
            import
                .check()
                .map_err(|e| Refusal::invalid_field("import", e))?;
            Recipe::Import(import)
        }
        _ => {
            return Err(Refusal::invalid_field(
                "script",
                "a graph runs a program (script) or imports RDF (import): one of the two",
            ));
        }
    };

    if let Some(id) = &payload.conversation {
        let conversation = crate::conversations::get(&mut tx, id)
            .await?
            .ok_or_else(|| Refusal::invalid_field("conversation", "No such conversation"))?;
        caller.check(Action::Manage, &conversation)?;
    }

    let graph = Graph {
        conversation: payload.conversation,
        documents: payload.documents,
        ..Graph::new(
            name(payload.name)?,
            managed,
            folder(payload.folder.as_deref())?,
            recipe,
            caller.actor(),
        )
    };
    persistence::insert(&mut tx, &may, &graph).await?;

    let graph = present(&mut tx, &caller, graph).await?;
    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(graph)))
}

#[utoipa::path(get, path = "/v1/graphs/{id}", tag = "Graphs", security(("bearer" = ["guest"])),
    params(("id" = String, Path, description = "Graph ID")),
    responses(
        (status = 200, description = "Graph details", body = Graph),
        (status = 404, description = "Graph not found", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn get_graph(
    caller: Anyone,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<impl IntoResponse, Refusal> {
    let mut tx = caller.begin(&state.db).await?;
    crate::graphs::sweep(&mut tx).await?;
    let graph = readable(&mut tx, &caller, &id).await?;
    let graph = present(&mut tx, &caller, graph).await?;
    tx.commit().await?;
    Ok(Json(graph))
}

#[utoipa::path(patch, path = "/v1/graphs/{id}", tag = "Graphs", security(("bearer" = ["member"])),
    params(("id" = String, Path, description = "Graph ID")),
    request_body = DraftEdits,
    responses(
        (status = 200, description = "The draft, edited", body = Graph),
        (status = 400, description = "The name or folder is misspelled (`data.field`)", body = Problem, content_type = "application/problem+json"),
        (status = 403, description = "Not a Writer of this graph (`rbac/forbidden`)", body = Problem, content_type = "application/problem+json"),
        (status = 404, description = "Graph not found", body = Problem, content_type = "application/problem+json"),
        (status = 409, description = "Not a draft: `graph/not-draft`", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn edit_draft(
    caller: Member,
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(edits): Json<DraftEdits>,
) -> Result<impl IntoResponse, Refusal> {
    let mut tx = caller.begin(&state.db).await?;
    let stored = any(&mut tx, &id).await?;
    let may = caller.ensure(Action::Manage, &stored)?;
    let graph = transition(&mut tx, &may, |graph| {
        graph.edit()?;
        edits.clone().apply(graph)
    })
    .await?;
    let graph = present(&mut tx, &caller, graph).await?;
    tx.commit().await?;
    Ok(Json(graph))
}

#[utoipa::path(post, path = "/v1/graphs/{id}/submit", tag = "Graphs", security(("bearer" = ["member"])),
    params(("id" = String, Path, description = "Graph ID")),
    request_body = DraftEdits,
    responses(
        (status = 200, description = "The draft is now a graph to run, idle, under the same id", body = Graph),
        (status = 400, description = "The name or folder is missing or misspelled (`data.field`)", body = Problem, content_type = "application/problem+json"),
        (status = 403, description = "Not a Writer of this graph (`rbac/forbidden`)", body = Problem, content_type = "application/problem+json"),
        (status = 404, description = "Graph not found", body = Problem, content_type = "application/problem+json"),
        (status = 409, description = "Not a draft (`graph/not-draft`), or another graph writes to that folder already (`graph/folder-taken`; the graph stays a draft, unchanged)", body = Problem, content_type = "application/problem+json"),
    )
)]
/// A draft becomes a graph to run, in place: the edits, the folder check and
/// the promotion are one write, so a refusal leaves the draft as it was and a
/// success leaves no draft behind. It waits `idle` until someone runs it.
pub async fn submit_graph(
    caller: Member,
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(edits): Json<DraftEdits>,
) -> Result<impl IntoResponse, Refusal> {
    let mut tx = caller.begin(&state.db).await?;
    let stored = any(&mut tx, &id).await?;
    let may = caller.ensure(Action::Manage, &stored)?;
    let graph = transition(&mut tx, &may, |graph| {
        graph.edit()?;
        edits.clone().apply(graph)?;
        Ok(graph.submit()?)
    })
    .await?;
    let graph = present(&mut tx, &caller, graph).await?;
    tx.commit().await?;
    Ok(Json(graph))
}

#[utoipa::path(post, path = "/v1/graphs/{id}/run", tag = "Graphs", security(("bearer" = ["member"])),
    params(("id" = String, Path, description = "Graph ID")),
    responses(
        (status = 200, description = "The graph runs, and the caller is its runner: the browser that asked runs the program and reports on it", body = Graph),
        (status = 400, description = "A draft, which is submitted before it runs", body = Problem, content_type = "application/problem+json"),
        (status = 404, description = "Graph not found", body = Problem, content_type = "application/problem+json"),
        (status = 409, description = "It runs already (`graph/already-running`)", body = Problem, content_type = "application/problem+json"),
    )
)]
/// Start a run, with the caller as its runner — any editor runs any graph:
/// running is operating it, not changing it. Of a graph never run, or again —
/// over the last run's output, in the same folder. One compare-and-set on the
/// stored status, so of two runs asked at once one starts and the other is
/// `graph/already-running`. The run's lease starts now.
pub async fn run_graph(
    caller: Member,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<impl IntoResponse, Refusal> {
    let mut tx = caller.begin(&state.db).await?;
    crate::graphs::sweep(&mut tx).await?;
    let stored = any(&mut tx, &id).await?;
    let may = caller.ensure(Action::Operate, &stored)?;
    let graph = transition(&mut tx, &may, |graph| Ok(graph.run(caller.actor())?)).await?;
    let graph = present(&mut tx, &caller, graph).await?;
    tx.commit().await?;
    Ok(Json(graph))
}

#[utoipa::path(post, path = "/v1/graphs/{id}/status", tag = "Graphs", security(("bearer" = ["member"])),
    params(("id" = String, Path, description = "Graph ID")),
    request_body = GraphStatusReport,
    responses(
        (status = 200, description = "Recorded: the lease renewed, or the run's end; and whether the run is asked to stop", body = RunSignal),
        (status = 400, description = "The status is not running or an end, or the graph is a draft", body = Problem, content_type = "application/problem+json"),
        (status = 403, description = "Not the graph's runner (`rbac/forbidden`)", body = Problem, content_type = "application/problem+json"),
        (status = 404, description = "Graph not found", body = Problem, content_type = "application/problem+json"),
        (status = 409, description = "Nothing runs (`graph/not-running`), or the run has ended (`graph/ended`): the sweep's `graph/abandoned` among them", body = Problem, content_type = "application/problem+json"),
    )
)]
/// The runner's one report, taken from the runner alone: `running` renews the
/// lease — a run no report has renewed for the lease (60 s) is swept as
/// `graph/abandoned`; an end records how the run ended, and dates it. The
/// answer says whether someone asked the run to stop.
pub async fn report_status(
    caller: Member,
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(payload): Json<GraphStatusReport>,
) -> Result<Json<RunSignal>, Refusal> {
    // The beat, every 15 s of every run: one statement, for the runner's run.
    // Anything else — an end, a lease that lapsed, someone not the runner —
    // reads the graph and moves it, or says why not.
    let now = jiff::Timestamp::now();
    let mut tx = caller.begin(&state.db).await?;
    if payload.status == GraphStatus::Running
        && let Some(cancel_requested) =
            persistence::renew(&mut tx, &id, &caller.user_id, now).await?
    {
        tx.commit().await?;
        return Ok(Json(RunSignal { cancel_requested }));
    }
    crate::graphs::sweep(&mut tx).await?;
    // Only the runner's report is taken (`Graph::report`); reading the graph
    // is what the runner is asked here, as anyone who may see it is.
    let stored = any(&mut tx, &id).await?;
    let may = caller.ensure(Action::Read, &stored)?;
    let graph = transition(&mut tx, &may, |graph| {
        Ok(graph.report(
            &caller.user_id,
            payload.status.clone(),
            payload.problem.clone().map(crate::error::titled),
        )?)
    })
    .await?;
    tx.commit().await?;
    Ok(Json(RunSignal {
        cancel_requested: graph.cancel_requested,
    }))
}

#[utoipa::path(post, path = "/v1/graphs/{id}/stop", tag = "Graphs", security(("bearer" = ["member"])),
    params(("id" = String, Path, description = "Graph ID")),
    responses(
        (status = 200, description = "The run is asked to stop: its runner aborts on its next report and reports `cancelled`", body = Graph),
        (status = 403, description = "Neither its runner nor a Writer of this graph (`rbac/forbidden`)", body = Problem, content_type = "application/problem+json"),
        (status = 404, description = "Graph not found", body = Problem, content_type = "application/problem+json"),
        (status = 409, description = "Nothing runs (`graph/not-running`), or the run has ended (`graph/ended`)", body = Problem, content_type = "application/problem+json"),
    )
)]
/// Ask a run to stop, from wherever it is watched: its runner may, the graph's
/// owner and an admin. Cooperative — the browser running it hears it in the answer to its
/// next report and ends the run `cancelled`; if that browser is gone, the
/// sweep ends it `graph/abandoned` once the lease lapses.
pub async fn stop_graph(
    caller: Member,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<impl IntoResponse, Refusal> {
    let mut tx = caller.begin(&state.db).await?;
    crate::graphs::sweep(&mut tx).await?;
    // Who may stop is the graph's to say (`Graph::stop`): its runner, or a Writer.
    let stored = readable(&mut tx, &caller, &id).await?;
    let may = caller.ensure(Action::Read, &stored)?;
    let graph = transition(&mut tx, &may, |graph| Ok(graph.stop(&caller)?)).await?;
    let graph = present(&mut tx, &caller, graph).await?;
    tx.commit().await?;
    Ok(Json(graph))
}

#[utoipa::path(delete, path = "/v1/graphs/{id}", tag = "Graphs", security(("bearer" = ["member"])),
    params(("id" = String, Path, description = "Graph ID")),
    responses(
        (status = 204, description = "Graph deleted"),
        (status = 403, description = "Not a Writer of this graph (`rbac/forbidden`)", body = Problem, content_type = "application/problem+json"),
        (status = 404, description = "Graph not found", body = Problem, content_type = "application/problem+json"),
        (status = 409, description = "Graph is still running", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn delete_graph(
    caller: Member,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<impl IntoResponse, Refusal> {
    let mut tx = caller.begin(&state.db).await?;
    crate::graphs::sweep(&mut tx).await?;
    let graph = any(&mut tx, &id).await?;
    let may = caller.ensure(Action::Manage, &graph)?;
    graph.delete()?;
    persistence::delete(&mut tx, may).await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

/// The routes this module serves.
pub fn router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(list_graphs, create_graph))
        .routes(routes!(get_graph, edit_draft, delete_graph))
        .routes(routes!(submit_graph))
        .routes(routes!(run_graph))
        .routes(routes!(report_status))
        .routes(routes!(stop_graph))
}
