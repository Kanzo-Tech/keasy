use axum::Json;
use axum::extract::State;
use serde::Serialize;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use crate::authentication::middleware::Addressed;
use crate::configuration::ThemeFamily;
use crate::error::{Problem, Refusal, ServerCode};
use crate::startup::AppState;

/// How a workspace looks, as the deployment declares it (`KEASY_BRANDING_FILE`)
/// for every workspace it serves. Public: the web reads it to render the login
/// page and the first paint, before anyone has signed in. The look becomes each
/// workspace's own with its Settings (#229); until then one file serves all.
#[derive(Debug, Serialize, utoipa::ToSchema)]
pub struct Branding {
    /// The workspace's display name: its alias, until the organization's own
    /// name reaches keasy (the members API, #223).
    pub name: String,
    /// The Keycloak organization the request addresses, by alias: which entry
    /// of a session's organizations is this one.
    pub organization: String,
    /// The mark the shell shows: a URL or a path the web serves.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub logo: Option<String>,
    /// A theme stylesheet to inline on every page.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub theme_css: Option<String>,
    /// The theme families members may choose among; empty allows every
    /// shipped theme.
    pub families: Vec<ThemeFamily>,
    /// The family a visitor starts with; absent leaves the web's own.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub default: Option<String>,
    /// Members wear the default and choose nothing.
    pub lock: bool,
}

#[utoipa::path(get, path = "/v1/branding", tag = "Branding", security(()),
    responses(
        (status = 200, description = "The addressed workspace's declared look", body = Branding),
        (status = 404, description = "The request names no workspace (`workspace/unaddressed`)", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn get_branding(
    State(state): State<AppState>,
    addressed: Option<axum::Extension<Addressed>>,
) -> Result<Json<Branding>, Refusal> {
    let Some(axum::Extension(Addressed(alias))) = addressed else {
        return Err(Refusal::new(
            ServerCode::WorkspaceUnaddressed,
            "The request names no workspace",
        ));
    };
    let b = &*state.branding;
    Ok(Json(Branding {
        name: alias.clone(),
        organization: alias,
        logo: b.logo.clone(),
        theme_css: b.theme_css.clone(),
        families: b.families.clone(),
        default: b.default.clone(),
        lock: b.lock,
    }))
}

/// Public: what any visitor's first paint needs.
pub fn router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new().routes(routes!(get_branding))
}
