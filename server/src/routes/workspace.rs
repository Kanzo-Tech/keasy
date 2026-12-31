//! The workspace a request addresses, as its caller sees it, and what its
//! Owner decides about everyone else in it (#225, #227, #232).

use axum::Json;
use axum::extract::State;
use serde::Serialize;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use crate::authentication::permission::Authorized;
use crate::authentication::role::{Member, Owner, Role, WorkspaceSettings};
use crate::error::{Problem, Refusal};
use crate::startup::AppState;
use crate::workspaces::{self, Settings};

/// The workspace, as its caller sees it.
#[derive(Debug, Serialize, utoipa::ToSchema)]
pub struct Workspace {
    /// The Keycloak organization's id.
    #[schema(value_type = String)]
    pub id: uuid::Uuid,
    /// Its alias: the subdomain it is served at.
    pub alias: String,
    /// Its display name: its alias, until the organization's name reaches keasy.
    pub name: String,
    /// The caller's role in it.
    pub role: Role,
    pub settings: WorkspaceSettings,
    pub can: WorkspaceCan,
}

/// What the caller may do to the workspace itself.
#[derive(Debug, Serialize, utoipa::ToSchema)]
pub struct WorkspaceCan {
    /// Change its settings: an Owner's.
    pub manage: bool,
}

#[utoipa::path(get, path = "/v1/workspace", tag = "Workspace", security(("bearer" = ["member"])),
    responses((status = 200, description = "The workspace the request addresses, with the caller's role and its settings", body = Workspace))
)]
pub async fn get_workspace(caller: Member) -> Json<Workspace> {
    Json(Workspace {
        id: caller.workspace.id,
        alias: caller.workspace.alias.clone(),
        name: caller.workspace.alias.clone(),
        role: caller.role.unwrap_or(Role::Member),
        settings: caller.settings,
        can: WorkspaceCan {
            manage: caller.holds(Role::Owner),
        },
    })
}

#[utoipa::path(put, path = "/v1/workspace/settings", tag = "Workspace", security(("bearer" = ["owner"])),
    request_body = WorkspaceSettings,
    responses(
        (status = 200, description = "Stored, whole", body = WorkspaceSettings),
        (status = 400, description = "A field missing, unknown or misspelled", body = Problem, content_type = "application/problem+json"),
    )
)]
/// The Owner replaces the workspace's settings whole: what a Member holds on a
/// graph nobody shared with them, whether Members create graphs, whether a
/// graph may be shared outside the workspace, and whether Members bring their
/// own AI keys.
pub async fn put_settings(
    caller: Owner,
    State(state): State<AppState>,
    Json(settings): Json<WorkspaceSettings>,
) -> Result<Json<WorkspaceSettings>, Refusal> {
    let mut tx = caller.begin(&state.db).await?;
    workspaces::put_settings(
        &mut tx,
        Authorized::<Settings>::of(&caller)?,
        &settings,
        &caller.actor(),
    )
    .await?;
    let stored = workspaces::settings(&mut tx).await?;
    tx.commit().await?;
    Ok(Json(stored))
}

pub fn router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(get_workspace))
        .routes(routes!(put_settings))
}
