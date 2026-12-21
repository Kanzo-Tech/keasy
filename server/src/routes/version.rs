use axum::Json;
use serde::Serialize;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use crate::authentication::role::Reader;
use crate::startup::AppState;

/// The release this server was built from, as its tag spells it (`v0.1.0`): `images.yml` passes
/// the tag as `KEASY_VERSION`, and any other build is `dev`. Cargo's own version is not it: no
/// manifest here tracks the release.
const RELEASE: &str = match option_env!("KEASY_VERSION") {
    Some(v) => v,
    None => "dev",
};

/// Which keasy this instance runs. Each organization has a server of its own, deployed on its own,
/// so two workspaces can answer two releases.
#[derive(Debug, Serialize, utoipa::ToSchema)]
pub struct Version {
    /// The release tag, or `dev`.
    pub version: &'static str,
}

#[utoipa::path(get, path = "/v1/version", tag = "Version", security(("bearer" = ["reader"])),
    responses((status = 200, description = "The release this instance runs", body = Version))
)]
/// Every member reads it; nobody else needs to know which release to aim at.
pub async fn get_version(_: Reader) -> Json<Version> {
    Json(Version { version: RELEASE })
}

/// The sidebar reads it beside the workspace, so only a signed-in member asks.
pub fn router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new().routes(routes!(get_version))
}
