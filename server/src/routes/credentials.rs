//! Storage credentials, an Owner's: Settings › Security › Credentials. And
//! what keasy is in each cloud, which the screen that creates one shows so
//! the workspace's cloud can be told to trust it.

use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::IntoResponse;
use serde::Deserialize;
use utoipa::ToSchema;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use crate::authentication::permission::{Action, Kind};
use crate::authentication::role::Owner;
use crate::credentials::{external_id, named, persistence};
use crate::domain::{CredentialView, Identity, ResourceName, StorageIdentity, ValidationReport};
use crate::error::{Problem, Refusal};
use crate::routes::external_locations::asker;
use crate::startup::AppState;

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateCredentialRequest {
    #[schema(value_type = ResourceName)]
    pub name: String,
    /// Exactly one of `aws`, `azure`, `gcp`.
    #[serde(flatten)]
    pub identity: Identity,
    #[serde(default)]
    pub comment: Option<String>,
}

#[derive(Debug, Default, Deserialize, ToSchema)]
pub struct UpdateCredentialRequest {
    #[serde(default)]
    #[schema(value_type = Option<ResourceName>)]
    pub name: Option<String>,
    /// The identity, whole: an AWS role keeps its external ID.
    #[serde(default, flatten)]
    pub identity: Option<Identity>,
    #[serde(default)]
    pub comment: Option<String>,
}

#[utoipa::path(get, path = "/v1/credentials", tag = "Storage credentials", security(("bearer" = ["owner"])),
    responses((status = 200, description = "The storage credentials, with how many external locations use each", body = Vec<CredentialView>))
)]
pub async fn list_credentials(
    caller: Owner,
    State(state): State<AppState>,
) -> Result<impl IntoResponse, Refusal> {
    let mut tx = caller.begin(&state.db).await?;
    Ok(Json(persistence::list(&mut tx).await?))
}

#[utoipa::path(post, path = "/v1/credentials", tag = "Storage credentials", security(("bearer" = ["owner"])),
    request_body = CreateCredentialRequest,
    responses(
        (status = 201, description = "Stored, untested; an AWS role's `external_id` is generated and returned, for its trust policy. `validate` next", body = CredentialView),
        (status = 400, description = "A field missing or misspelled, or not exactly one cloud", body = Problem, content_type = "application/problem+json"),
        (status = 409, description = "A credential of that name", body = Problem, content_type = "application/problem+json"),
    )
)]
/// Unity Catalog's order: create, put the external ID in the trust policy,
/// then Validate. A credential is not tested when it is created, because the
/// cloud cannot trust keasy before the external ID exists.
pub async fn create_credential(
    caller: Owner,
    State(state): State<AppState>,
    Json(request): Json<CreateCredentialRequest>,
) -> Result<impl IntoResponse, Refusal> {
    ResourceName::parse(&request.name).map_err(|e| Refusal::invalid_field("name", e))?;
    let mut identity = request.identity;
    identity.validate().map_err(Refusal::invalid)?;
    if let Identity::Aws(role) = &mut identity {
        role.external_id = external_id();
    }
    let may = caller.ensure_create(Kind::Credential)?;
    let mut tx = caller.begin(&state.db).await?;
    persistence::insert(
        &mut tx,
        &may,
        &request.name,
        &identity,
        request.comment.as_deref(),
        &caller.actor(),
    )
    .await?;
    let view = named(&mut tx, &request.name).await?;
    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(view)))
}

#[utoipa::path(get, path = "/v1/credentials/{name}", tag = "Storage credentials", security(("bearer" = ["owner"])),
    params(("name" = String, Path, description = "Storage credential name")),
    responses(
        (status = 200, description = "The storage credential", body = CredentialView),
        (status = 404, description = "No such storage credential", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn get_credential(
    caller: Owner,
    State(state): State<AppState>,
    Path(name): Path<String>,
) -> Result<impl IntoResponse, Refusal> {
    let mut tx = caller.begin(&state.db).await?;
    Ok(Json(named(&mut tx, &name).await?))
}

#[utoipa::path(patch, path = "/v1/credentials/{name}", tag = "Storage credentials", security(("bearer" = ["owner"])),
    params(("name" = String, Path, description = "Storage credential name")),
    request_body = UpdateCredentialRequest,
    responses(
        (status = 200, description = "Stored, untested again", body = CredentialView),
        (status = 400, description = "A field missing or misspelled, or another cloud than its locations'", body = Problem, content_type = "application/problem+json"),
        (status = 404, description = "No such storage credential", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn update_credential(
    caller: Owner,
    State(state): State<AppState>,
    Path(name): Path<String>,
    Json(request): Json<UpdateCredentialRequest>,
) -> Result<impl IntoResponse, Refusal> {
    let mut tx = caller.begin(&state.db).await?;
    let current = named(&mut tx, &name).await?;
    let mut updated = current.clone();
    if let Some(v) = request.name {
        ResourceName::parse(&v).map_err(|e| Refusal::invalid_field("name", e))?;
        updated.name = v;
    }
    if let Some(mut identity) = request.identity {
        identity.validate().map_err(Refusal::invalid)?;
        if identity.cloud() != current.cloud && current.used_by > 0 {
            return Err(Refusal::invalid(format!(
                "{} external location(s) in {} use {name:?}: it stays in that cloud",
                current.used_by,
                current.cloud.as_ref()
            )));
        }
        // The external ID is the role's trust in this credential: it survives an edit.
        if let (Identity::Aws(new), Identity::Aws(old)) = (&mut identity, &current.identity) {
            new.external_id = old.external_id.clone();
        } else if let Identity::Aws(new) = &mut identity {
            new.external_id = external_id();
        }
        updated.cloud = identity.cloud();
        updated.identity = identity;
    }
    if request.comment.is_some() {
        updated.comment = request.comment;
    }
    persistence::update(
        &mut tx,
        caller.ensure(Action::Manage, &current)?,
        &updated,
        &caller.actor(),
    )
    .await?;
    let view = named(&mut tx, &updated.name).await?;
    tx.commit().await?;
    Ok(Json(view))
}

#[utoipa::path(delete, path = "/v1/credentials/{name}", tag = "Storage credentials", security(("bearer" = ["owner"])),
    params(("name" = String, Path, description = "Storage credential name")),
    responses(
        (status = 204, description = "Deleted"),
        (status = 404, description = "No such storage credential", body = Problem, content_type = "application/problem+json"),
        (status = 409, description = "External locations use it; `dependents` names them", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn delete_credential(
    caller: Owner,
    State(state): State<AppState>,
    Path(name): Path<String>,
) -> Result<impl IntoResponse, Refusal> {
    let mut tx = caller.begin(&state.db).await?;
    let current = named(&mut tx, &name).await?;
    persistence::delete(&mut tx, caller.ensure(Action::Manage, &current)?).await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(post, path = "/v1/credentials/{name}/validate", tag = "Storage credentials", security(("bearer" = ["owner"])),
    params(("name" = String, Path, description = "Storage credential name")),
    responses(
        (status = 200, description = "Whether keasy can act as it: the role assumed, the app signed into, the service account impersonated. Stored with the credential", body = ValidationReport),
        (status = 404, description = "No such storage credential", body = Problem, content_type = "application/problem+json"),
        (status = 504, description = "The storage service did not answer in time", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn validate_credential(
    caller: Owner,
    State(state): State<AppState>,
    Path(name): Path<String>,
) -> Result<impl IntoResponse, Refusal> {
    let credential = named(&mut caller.begin(&state.db).await?, &name).await?;
    caller.check(Action::Operate, &credential)?;
    let report =
        crate::external_locations::probe::credential(asker(&caller, &state), &credential.identity)
            .await?
            .taken_by(&caller.actor());
    let mut tx = caller.begin(&state.db).await?;
    persistence::set_validation(
        &mut tx,
        caller.ensure(Action::Operate, &credential)?,
        &report,
    )
    .await?;
    tx.commit().await?;
    Ok(Json(report))
}

#[utoipa::path(get, path = "/v1/storage-identity", tag = "Storage credentials", security(("bearer" = ["owner"])),
    responses(
        (status = 200, description = "keasy's identity in each cloud it has one in: what a credential's trust names", body = StorageIdentity),
        (status = 502, description = "The storage service refused", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn storage_identity(
    caller: Owner,
    State(state): State<AppState>,
) -> Result<impl IntoResponse, Refusal> {
    Ok(Json(asker(&caller, &state).identity().await?))
}

/// The routes this module serves.
pub fn router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(list_credentials, create_credential))
        .routes(routes!(
            get_credential,
            update_credential,
            delete_credential
        ))
        .routes(routes!(validate_credential))
        .routes(routes!(storage_identity))
}
