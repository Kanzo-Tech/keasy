use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::IntoResponse;
use object_store::ObjectMeta;
use object_store::path::Path as ObjectPath;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use crate::authentication::permission::{Action, Authorized, Kind};
use crate::authentication::role::{Caller, Member};
use crate::connections::{Commit, Over, Prober, named, persistence};
use crate::domain::{ConnectionView, Provenance, ResourceName, StorageTarget, ValidationReport};
use crate::error::{Problem, Refusal};
use crate::startup::AppState;
use crate::storage_client;

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateConnectionRequest {
    /// What programs write after `@`, and the connection's key.
    #[schema(value_type = ResourceName)]
    pub name: String,
    pub target: StorageTarget,
}

#[derive(Debug, Default, Deserialize, ToSchema)]
pub struct UpdateConnectionRequest {
    #[serde(default)]
    #[schema(value_type = Option<ResourceName>)]
    pub name: Option<String>,
    #[serde(default)]
    pub target: Option<StorageTarget>,
}

/// What `GET /v1/connections/{name}/files` lists: a folder under the
/// connection's prefix, and how many objects at most.
#[derive(Debug, Deserialize, utoipa::IntoParams)]
#[into_params(parameter_in = Query)]
pub struct FilesQuery {
    /// A folder under the connection's prefix (`dynamic/`, `a/b`), to list
    /// only what is under it. No `.` or `..` segments.
    pub prefix: Option<String>,
    /// At most this many objects: 1000 when left out, and never more.
    pub limit: Option<usize>,
}

/// The most objects one listing answers: a listing is a page a person reads,
/// not an inventory of the store.
const MAX_FILES: usize = 1000;

/// The objects under a connection's prefix, the first `limit` of them.
#[derive(Debug, Serialize, ToSchema)]
pub struct FileListing {
    pub files: Vec<FileEntry>,
    /// More objects lie under the prefix than were listed.
    pub truncated: bool,
}

/// One object under a connection's prefix.
#[derive(Debug, Serialize, ToSchema)]
pub struct FileEntry {
    pub path: String,
    pub size: u64,
}

impl From<ObjectMeta> for FileEntry {
    fn from(meta: ObjectMeta) -> Self {
        Self {
            path: meta.location.to_string(),
            size: meta.size,
        }
    }
}

/// Whether `caller` may make `proposed` of the connection `current` was:
/// manage it as it was, and manage the sink if it becomes the sink — an
/// Owner's alone.
fn may_change<'a>(
    caller: &Caller,
    current: &'a ConnectionView,
    proposed: &ConnectionView,
) -> Result<Authorized<&'a ConnectionView>, Refusal> {
    let may = caller.ensure(Action::Manage, current)?;
    if proposed.target.is_sink() {
        caller.check(Action::Manage, proposed)?;
    }
    Ok(may)
}

/// Whether `caller` may create `proposed`: a source any member makes, and
/// owns; the sink an Owner.
fn may_create(caller: &Caller, proposed: &ConnectionView) -> Result<Authorized<Kind>, Refusal> {
    caller.ensure_create(if proposed.target.is_sink() {
        Kind::Sink
    } else {
        Kind::Source
    })
}

#[utoipa::path(get, path = "/v1/connections", tag = "Connections", security(("bearer" = ["member"])),
    responses((status = 200, description = "The connections", body = Vec<ConnectionView>))
)]
pub async fn list_connections(
    caller: Member,
    State(state): State<AppState>,
) -> Result<impl IntoResponse, Refusal> {
    let mut tx = caller.begin(&state.db).await?;
    let connections = persistence::list(&mut tx).await?;
    Ok(Json(
        connections
            .into_iter()
            .map(|c| c.seen_by(&caller))
            .collect::<Vec<_>>(),
    ))
}

/// What `POST /v1/connections` asks besides the connection itself.
#[derive(Debug, Default, Deserialize, utoipa::IntoParams)]
#[into_params(parameter_in = Query)]
pub struct CreateQuery {
    /// Check and probe the connection as a create would, answer the same, and
    /// store nothing — Kubernetes' `dryRun`.
    #[serde(default)]
    pub dry_run: bool,
}

#[utoipa::path(post, path = "/v1/connections", tag = "Connections", security(("bearer" = ["member"])),
    params(CreateQuery),
    request_body = CreateConnectionRequest,
    responses(
        (status = 200, description = "`dry_run`: the connection as it would be stored, with the probe's report; nothing is stored", body = ConnectionView),
        (status = 201, description = "Validated and stored", body = ConnectionView),
        (status = 400, description = "Not a storage URL, or one outside the deployment's storage (`store/undeclared`)", body = Problem, content_type = "application/problem+json"),
        (status = 403, description = "A sink by anyone but an admin", body = Problem, content_type = "application/problem+json"),
        (status = 409, description = "A connection of that name, or a second sink", body = Problem, content_type = "application/problem+json"),
        (status = 422, description = "The connection did not validate", body = Problem, content_type = "application/problem+json"),
        (status = 504, description = "The store did not answer the probe in time", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn create_connection(
    caller: Member,
    State(state): State<AppState>,
    Query(query): Query<CreateQuery>,
    Json(request): Json<CreateConnectionRequest>,
) -> Result<impl IntoResponse, Refusal> {
    let (commit, status) = if query.dry_run {
        (Commit::DryRun, StatusCode::OK)
    } else {
        (Commit::Store, StatusCode::CREATED)
    };
    let view = create(&caller, &state, request, commit).await?;
    Ok((status, Json(view)))
}

async fn create(
    caller: &Member,
    state: &AppState,
    request: CreateConnectionRequest,
    commit: Commit,
) -> Result<ConnectionView, Refusal> {
    let proposed = ConnectionView {
        name: request.name.clone(),
        target: request.target.clone(),
        owner: caller.actor(),
        provenance: Provenance::created(caller.actor()),
        validation: None,
        can: Default::default(),
    };
    let may = may_create(caller, &proposed)?;
    let mut tx = caller.begin(&state.db).await?;
    let view = crate::connections::create(
        &mut tx,
        &may,
        request.name,
        request.target,
        &caller.actor(),
        Some(Prober {
            service: &state.storage,
            token: &caller.token,
        }),
        commit,
    )
    .await?;
    tx.commit().await?;
    Ok(view.seen_by(caller))
}

#[utoipa::path(get, path = "/v1/connections/{name}", tag = "Connections", security(("bearer" = ["member"])),
    params(("name" = String, Path, description = "Connection name")),
    responses(
        (status = 200, description = "The connection", body = ConnectionView),
        (status = 404, description = "No such connection", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn get_connection(
    caller: Member,
    State(state): State<AppState>,
    Path(name): Path<String>,
) -> Result<impl IntoResponse, Refusal> {
    let mut tx = caller.begin(&state.db).await?;
    Ok(Json(named(&mut tx, &name).await?.seen_by(&caller)))
}

#[utoipa::path(patch, path = "/v1/connections/{name}", tag = "Connections", security(("bearer" = ["member"])),
    params(("name" = String, Path, description = "Connection name")),
    request_body = UpdateConnectionRequest,
    responses(
        (status = 200, description = "Validated again and stored", body = ConnectionView),
        (status = 400, description = "Not a storage URL, or one outside the deployment's storage (`store/undeclared`)", body = Problem, content_type = "application/problem+json"),
        (status = 403, description = "Neither its owner nor an admin; the sink, anyone but an admin", body = Problem, content_type = "application/problem+json"),
        (status = 404, description = "No such connection", body = Problem, content_type = "application/problem+json"),
        (status = 422, description = "The connection did not validate", body = Problem, content_type = "application/problem+json"),
        (status = 504, description = "The store did not answer the probe in time", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn update_connection(
    caller: Member,
    State(state): State<AppState>,
    Path(name): Path<String>,
    Json(request): Json<UpdateConnectionRequest>,
) -> Result<impl IntoResponse, Refusal> {
    let mut tx = caller.begin(&state.db).await?;
    let current = named(&mut tx, &name).await?;
    let mut updated = current.clone();
    if let Some(new_name) = request.name {
        updated.name = new_name;
    }
    if let Some(target) = request.target {
        updated.target = target;
    }
    let may = may_change(&caller, &current, &updated)?;
    let saved = crate::connections::save(
        &mut tx,
        Over::Stored(may),
        updated,
        &caller.actor(),
        Some(Prober {
            service: &state.storage,
            token: &caller.token,
        }),
        Commit::Store,
    )
    .await?;
    tx.commit().await?;
    Ok(Json(saved.seen_by(&caller)))
}

#[utoipa::path(delete, path = "/v1/connections/{name}", tag = "Connections", security(("bearer" = ["member"])),
    params(("name" = String, Path, description = "Connection name")),
    responses(
        (status = 204, description = "Deleted"),
        (status = 403, description = "Neither its owner nor an admin; the sink, anyone but an admin", body = Problem, content_type = "application/problem+json"),
        (status = 404, description = "No such connection", body = Problem, content_type = "application/problem+json"),
        (status = 409, description = "Graphs wrote their output to it; `dependents` names them", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn delete_connection(
    caller: Member,
    State(state): State<AppState>,
    Path(name): Path<String>,
) -> Result<impl IntoResponse, Refusal> {
    let mut tx = caller.begin(&state.db).await?;
    let current = named(&mut tx, &name).await?;
    persistence::delete(&mut tx, caller.ensure(Action::Manage, &current)?).await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(post, path = "/v1/connections/{name}/validate", tag = "Connections", security(("bearer" = ["member"])),
    params(("name" = String, Path, description = "Connection name")),
    responses(
        (status = 200, description = "The probe's report, stored with the connection and naming who asked for it", body = ValidationReport),
        (status = 403, description = "The sink, tested by anyone but an admin", body = Problem, content_type = "application/problem+json"),
        (status = 404, description = "No such connection", body = Problem, content_type = "application/problem+json"),
        (status = 504, description = "The store did not answer the probe in time", body = Problem, content_type = "application/problem+json"),
    )
)]
/// LIST a source, WRITE under the sink, with what the storage service vends to
/// the caller. Any editor tests a source,
/// an admin the sink: testing operates a connection, it does not change it, so
/// who asked is kept on the report and never as who updated the connection.
pub async fn validate_connection(
    caller: Member,
    State(state): State<AppState>,
    Path(name): Path<String>,
) -> Result<impl IntoResponse, Refusal> {
    let connection = named(&mut caller.begin(&state.db).await?, &name).await?;
    caller.check(Action::Operate, &connection)?;
    let report =
        crate::connections::probe::connection(&state.storage, &caller.token, &connection.target)
            .await?
            .taken_by(&caller.actor());
    let mut tx = caller.begin(&state.db).await?;
    persistence::set_validation(
        &mut tx,
        caller.ensure(Action::Operate, &connection)?,
        &report,
    )
    .await?;
    tx.commit().await?;
    Ok(Json(report))
}

#[utoipa::path(get, path = "/v1/connections/{name}/files", tag = "Connections", security(("bearer" = ["member"])),
    params(("name" = String, Path, description = "Connection name"), FilesQuery),
    responses(
        (status = 200, description = "The first `limit` objects under the connection's prefix, or under `prefix` within it", body = FileListing),
        (status = 400, description = "Not a storage source, or a prefix that leaves it (`data.field`)", body = Problem, content_type = "application/problem+json"),
        (status = 404, description = "No such connection", body = Problem, content_type = "application/problem+json"),
        (status = 502, description = "The store refused the listing", body = Problem, content_type = "application/problem+json"),
        (status = 504, description = "The store did not answer in time", body = Problem, content_type = "application/problem+json"),
    )
)]
/// What lies under a source is used, not read: an editor lists it, as an
/// editor is vended a credential to read it. A reader reads curated outputs.
pub async fn list_connection_files(
    caller: Member,
    State(state): State<AppState>,
    Path(name): Path<String>,
    Query(query): Query<FilesQuery>,
) -> Result<impl IntoResponse, Refusal> {
    let under = ObjectPath::parse(query.prefix.as_deref().unwrap_or_default())
        .map_err(|e| Refusal::invalid_field("prefix", e.to_string()))?;
    let limit = query.limit.unwrap_or(MAX_FILES).min(MAX_FILES);
    let url = {
        let mut tx = caller.begin(&state.db).await?;
        // The sink is reached through its graphs, here as when a credential is vended for it.
        let source = crate::connections::source(&mut tx, &name).await?;
        caller.check(Action::Use, &source)?;
        crate::connections::location(&source)?
    };
    let (files, truncated) =
        storage_client::list_files(&state.storage, &caller.token, &url, &under, limit).await?;
    Ok(Json(FileListing {
        files: files.into_iter().map(FileEntry::from).collect(),
        truncated,
    }))
}

/// The routes this module serves.
pub fn router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(list_connections, create_connection))
        .routes(routes!(
            get_connection,
            update_connection,
            delete_connection
        ))
        .routes(routes!(validate_connection))
        .routes(routes!(list_connection_files))
}
