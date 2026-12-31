//! External locations: Unity Catalog's, with its names. An Owner creates one
//! over a storage credential; a Member reads and writes files under it as its
//! grants say (`/permissions`), and a program reads it as `@name/…`.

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

use crate::authentication::permission::{Action, Kind};
use crate::authentication::role::{Caller, Member, Owner};
use crate::domain::{
    ExternalLocationView, Permissions, PermissionsChange, ResourceName, ValidationReport,
};
use crate::error::{Problem, Refusal};
use crate::external_locations::{
    Commit, Over, Proposed, grants, holder, named, persistence, reach,
};
use crate::startup::AppState;
use crate::storage_client::{self, Asker};

#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct CreateExternalLocationRequest {
    /// What programs write after `@`, and the location's key.
    #[schema(value_type = ResourceName)]
    pub name: String,
    /// `s3://bucket/prefix/`, `abfss://container@account.dfs.core.windows.net/prefix/`
    /// or `gs://bucket/prefix/`.
    #[schema(format = "uri")]
    pub url: String,
    /// The storage credential that reaches it, by name: in the same cloud.
    pub credential: String,
    #[serde(default)]
    pub read_only: bool,
    #[serde(default)]
    pub comment: Option<String>,
}

#[derive(Debug, Default, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct UpdateExternalLocationRequest {
    #[serde(default)]
    #[schema(value_type = Option<ResourceName>)]
    pub name: Option<String>,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub credential: Option<String>,
    #[serde(default)]
    pub read_only: Option<bool>,
    #[serde(default)]
    pub comment: Option<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct UpdatePermissionsRequest {
    pub changes: Vec<PermissionsChange>,
}

/// What `GET /v1/external-locations/{name}/files` lists: a folder under the
/// location, and how many objects at most.
#[derive(Debug, Deserialize, utoipa::IntoParams)]
#[into_params(parameter_in = Query)]
pub struct FilesQuery {
    /// A folder under the location (`dynamic/`, `a/b`), to list only what is
    /// under it. No `.` or `..` segments.
    pub prefix: Option<String>,
    /// At most this many objects: 1000 when left out, and never more.
    pub limit: Option<usize>,
}

/// The most objects one listing answers: a listing is a page a person reads,
/// not an inventory of the store.
const MAX_FILES: usize = 1000;

/// The objects under a location, the first `limit` of them.
#[derive(Debug, Serialize, ToSchema)]
pub struct FileListing {
    pub files: Vec<FileEntry>,
    /// More objects lie under the prefix than were listed.
    pub truncated: bool,
}

/// One object under a location.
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

/// What `POST /v1/external-locations` asks besides the location itself.
#[derive(Debug, Default, Deserialize, utoipa::IntoParams)]
#[into_params(parameter_in = Query)]
pub struct CreateQuery {
    /// Check and test the location as a create would, answer the same, and
    /// store nothing — Kubernetes' `dryRun`.
    #[serde(default)]
    pub dry_run: bool,
}

/// The person who asks, as the storage service is asked for them.
pub fn asker<'a>(caller: &'a Caller, state: &'a AppState) -> Asker<'a> {
    Asker {
        service: &state.storage,
        token: &caller.token,
    }
}

#[utoipa::path(get, path = "/v1/external-locations", tag = "External locations", security(("bearer" = ["member"])),
    responses((status = 200, description = "The external locations, each with what the caller may do to it", body = Vec<ExternalLocationView>))
)]
pub async fn list_external_locations(
    caller: Member,
    State(state): State<AppState>,
) -> Result<impl IntoResponse, Refusal> {
    let mut tx = caller.begin(&state.db).await?;
    let locations = persistence::list(&mut tx, holder(&caller)).await?;
    Ok(Json(
        locations
            .into_iter()
            .map(|l| l.seen_by(&caller))
            .collect::<Vec<_>>(),
    ))
}

#[utoipa::path(post, path = "/v1/external-locations", tag = "External locations", security(("bearer" = ["owner"])),
    params(CreateQuery),
    request_body = CreateExternalLocationRequest,
    responses(
        (status = 200, description = "`dry_run`: the location as it would be stored, with its test's report; nothing is stored", body = ExternalLocationView),
        (status = 201, description = "Tested and stored, with READ FILES for the workspace's Members", body = ExternalLocationView),
        (status = 400, description = "Not a storage URL, no such credential, or a URL outside the credential's cloud (`store/undeclared`)", body = Problem, content_type = "application/problem+json"),
        (status = 403, description = "Anyone but an Owner", body = Problem, content_type = "application/problem+json"),
        (status = 409, description = "A location of that name, or one it overlaps (`location/overlaps`)", body = Problem, content_type = "application/problem+json"),
        (status = 422, description = "The location did not pass its test", body = Problem, content_type = "application/problem+json"),
        (status = 504, description = "The store did not answer the test in time", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn create_external_location(
    caller: Owner,
    State(state): State<AppState>,
    Query(query): Query<CreateQuery>,
    Json(request): Json<CreateExternalLocationRequest>,
) -> Result<impl IntoResponse, Refusal> {
    let (commit, status) = if query.dry_run {
        (Commit::DryRun, StatusCode::OK)
    } else {
        (Commit::Store, StatusCode::CREATED)
    };
    let may = caller.ensure_create(Kind::ExternalLocation)?;
    let mut tx = caller.begin(&state.db).await?;
    let view = crate::external_locations::create(
        &mut tx,
        &may,
        Proposed {
            name: request.name,
            url: request.url,
            credential: request.credential,
            read_only: request.read_only,
            comment: request.comment,
        },
        &caller.actor(),
        Some(asker(&caller, &state)),
        commit,
    )
    .await?;
    let view = named(&mut tx, holder(&caller), &view.name)
        .await
        .unwrap_or(view);
    tx.commit().await?;
    Ok((status, Json(view.seen_by(&caller))))
}

#[utoipa::path(get, path = "/v1/external-locations/{name}", tag = "External locations", security(("bearer" = ["member"])),
    params(("name" = String, Path, description = "External location name")),
    responses(
        (status = 200, description = "The external location", body = ExternalLocationView),
        (status = 404, description = "No such external location", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn get_external_location(
    caller: Member,
    State(state): State<AppState>,
    Path(name): Path<String>,
) -> Result<impl IntoResponse, Refusal> {
    let mut tx = caller.begin(&state.db).await?;
    Ok(Json(
        named(&mut tx, holder(&caller), &name)
            .await?
            .seen_by(&caller),
    ))
}

#[utoipa::path(patch, path = "/v1/external-locations/{name}", tag = "External locations", security(("bearer" = ["member"])),
    params(("name" = String, Path, description = "External location name")),
    request_body = UpdateExternalLocationRequest,
    responses(
        (status = 200, description = "Tested again and stored", body = ExternalLocationView),
        (status = 400, description = "Not a storage URL, no such credential, or a URL outside the credential's cloud (`store/undeclared`)", body = Problem, content_type = "application/problem+json"),
        (status = 403, description = "Neither its owner nor an Owner", body = Problem, content_type = "application/problem+json"),
        (status = 404, description = "No such external location", body = Problem, content_type = "application/problem+json"),
        (status = 422, description = "The location did not pass its test", body = Problem, content_type = "application/problem+json"),
        (status = 504, description = "The store did not answer the test in time", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn update_external_location(
    caller: Member,
    State(state): State<AppState>,
    Path(name): Path<String>,
    Json(request): Json<UpdateExternalLocationRequest>,
) -> Result<impl IntoResponse, Refusal> {
    let mut tx = caller.begin(&state.db).await?;
    let current = named(&mut tx, holder(&caller), &name).await?;
    let mut updated = current.clone();
    if let Some(v) = request.name {
        updated.name = v;
    }
    if let Some(v) = request.url {
        updated.url = v;
    }
    if let Some(v) = request.credential {
        // Naming another credential reaches whatever it reaches: an Owner's.
        caller.require(crate::authentication::role::Role::Owner)?;
        updated.credential = v;
    }
    if let Some(v) = request.read_only {
        updated.read_only = v;
    }
    if request.comment.is_some() {
        updated.comment = request.comment;
    }
    let may = caller.ensure(Action::Manage, &current)?;
    let saved = crate::external_locations::save(
        &mut tx,
        Over::Stored(may),
        updated,
        &caller.actor(),
        Some(asker(&caller, &state)),
        Commit::Store,
    )
    .await?;
    let saved = named(&mut tx, holder(&caller), &saved.name).await?;
    tx.commit().await?;
    Ok(Json(saved.seen_by(&caller)))
}

#[utoipa::path(delete, path = "/v1/external-locations/{name}", tag = "External locations", security(("bearer" = ["member"])),
    params(("name" = String, Path, description = "External location name")),
    responses(
        (status = 204, description = "Deleted, with its grants"),
        (status = 403, description = "Neither its owner nor an Owner", body = Problem, content_type = "application/problem+json"),
        (status = 404, description = "No such external location", body = Problem, content_type = "application/problem+json"),
        (status = 409, description = "The managed storage, or graphs wrote their output under it; `dependents` names them", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn delete_external_location(
    caller: Member,
    State(state): State<AppState>,
    Path(name): Path<String>,
) -> Result<impl IntoResponse, Refusal> {
    let mut tx = caller.begin(&state.db).await?;
    let current = named(&mut tx, holder(&caller), &name).await?;
    persistence::delete(&mut tx, caller.ensure(Action::Manage, &current)?).await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(post, path = "/v1/external-locations/{name}/test", tag = "External locations", security(("bearer" = ["member"])),
    params(("name" = String, Path, description = "External location name")),
    responses(
        (status = 200, description = "The test's report: LIST, and WRITE unless read-only. Stored with the location, naming who asked", body = ValidationReport),
        (status = 403, description = "Neither its owner nor an Owner", body = Problem, content_type = "application/problem+json"),
        (status = 404, description = "No such external location", body = Problem, content_type = "application/problem+json"),
        (status = 504, description = "The store did not answer the test in time", body = Problem, content_type = "application/problem+json"),
    )
)]
/// Unity Catalog's Test connection, with what the storage service vends to
/// the caller. Testing does not change the location, so who asked is kept on
/// the report and never as who updated it.
pub async fn test_external_location(
    caller: Member,
    State(state): State<AppState>,
    Path(name): Path<String>,
) -> Result<impl IntoResponse, Refusal> {
    let (location, reach) = {
        let mut tx = caller.begin(&state.db).await?;
        let location = named(&mut tx, holder(&caller), &name).await?;
        caller.check(Action::Manage, &location)?;
        let reach = reach(&mut tx, &location).await?;
        (location, reach)
    };
    let report = crate::external_locations::probe::location(
        asker(&caller, &state),
        &reach,
        location.read_only,
    )
    .await?
    .taken_by(&caller.actor());
    let mut tx = caller.begin(&state.db).await?;
    persistence::set_validation(&mut tx, caller.ensure(Action::Manage, &location)?, &report)
        .await?;
    tx.commit().await?;
    Ok(Json(report))
}

#[utoipa::path(get, path = "/v1/external-locations/{name}/permissions", tag = "External locations", security(("bearer" = ["member"])),
    params(("name" = String, Path, description = "External location name")),
    responses(
        (status = 200, description = "Who holds READ FILES and WRITE FILES on it; an Owner holds both and is not listed", body = Permissions),
        (status = 404, description = "No such external location", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn get_permissions(
    caller: Member,
    State(state): State<AppState>,
    Path(name): Path<String>,
) -> Result<impl IntoResponse, Refusal> {
    let mut tx = caller.begin(&state.db).await?;
    let location = named(&mut tx, holder(&caller), &name).await?;
    caller.check(Action::Read, &location)?;
    Ok(Json(grants::on(&mut tx, &location.name).await?))
}

#[utoipa::path(patch, path = "/v1/external-locations/{name}/permissions", tag = "External locations", security(("bearer" = ["member"])),
    params(("name" = String, Path, description = "External location name")),
    request_body = UpdatePermissionsRequest,
    responses(
        (status = 200, description = "The grants, as they stand after the changes", body = Permissions),
        (status = 400, description = "WRITE FILES on a read-only location, or a person the workspace has never seen", body = Problem, content_type = "application/problem+json"),
        (status = 403, description = "Neither its owner nor an Owner", body = Problem, content_type = "application/problem+json"),
        (status = 404, description = "No such external location", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn update_permissions(
    caller: Member,
    State(state): State<AppState>,
    Path(name): Path<String>,
    Json(request): Json<UpdatePermissionsRequest>,
) -> Result<impl IntoResponse, Refusal> {
    let mut tx = caller.begin(&state.db).await?;
    let location = named(&mut tx, holder(&caller), &name).await?;
    grants::change(
        &mut tx,
        caller.ensure(Action::Manage, &location)?,
        &request.changes,
        &caller.actor(),
    )
    .await?;
    let now = grants::on(&mut tx, &location.name).await?;
    tx.commit().await?;
    Ok(Json(now))
}

#[utoipa::path(get, path = "/v1/external-locations/{name}/files", tag = "External locations", security(("bearer" = ["member"])),
    params(("name" = String, Path, description = "External location name"), FilesQuery),
    responses(
        (status = 200, description = "The first `limit` objects under the location, or under `prefix` within it", body = FileListing),
        (status = 400, description = "A prefix that leaves the location (`data.field`)", body = Problem, content_type = "application/problem+json"),
        (status = 403, description = "No READ FILES on it", body = Problem, content_type = "application/problem+json"),
        (status = 404, description = "No such external location", body = Problem, content_type = "application/problem+json"),
        (status = 502, description = "The store refused the listing", body = Problem, content_type = "application/problem+json"),
        (status = 504, description = "The store did not answer in time", body = Problem, content_type = "application/problem+json"),
    )
)]
/// What lies under a location is listed by whoever holds READ FILES on it, as
/// they are vended a credential to read it.
pub async fn list_files(
    caller: Member,
    State(state): State<AppState>,
    Path(name): Path<String>,
    Query(query): Query<FilesQuery>,
) -> Result<impl IntoResponse, Refusal> {
    let under = ObjectPath::parse(query.prefix.as_deref().unwrap_or_default())
        .map_err(|e| Refusal::invalid_field("prefix", e.to_string()))?;
    let limit = query.limit.unwrap_or(MAX_FILES).min(MAX_FILES);
    let reach = {
        let mut tx = caller.begin(&state.db).await?;
        let location = named(&mut tx, holder(&caller), &name).await?;
        caller.check(Action::Use, &location)?;
        reach(&mut tx, &location).await?
    };
    let (files, truncated) =
        storage_client::list_files(asker(&caller, &state), &reach, &under, limit).await?;
    Ok(Json(FileListing {
        files: files.into_iter().map(FileEntry::from).collect(),
        truncated,
    }))
}

/// The routes this module serves.
pub fn router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(list_external_locations, create_external_location))
        .routes(routes!(
            get_external_location,
            update_external_location,
            delete_external_location
        ))
        .routes(routes!(test_external_location))
        .routes(routes!(get_permissions, update_permissions))
        .routes(routes!(list_files))
}
