//! A graph's saved dashboard: read and replaced whole by the member who owns
//! the graph.

use axum::Json;
use axum::extract::{Path, State};
use serde::Deserialize;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use crate::authentication::permission::Action;
use crate::authentication::role::{Anyone, Member};
use crate::domain::Dashboard;
use crate::error::{Problem, Refusal, ServerCode};
use crate::graphs::{any, dashboards, readable};
use crate::startup::AppState;

/// The most a saved dashboard may weigh, as stored JSON. A layout and its
/// encodings, not data.
pub const MAX_SPEC_BYTES: usize = 256 * 1024;

#[derive(Debug, Deserialize, utoipa::ToSchema)]
pub struct PutDashboardRequest {
    /// The dashboard, as the web serialises it: any JSON object.
    #[schema(value_type = std::collections::HashMap<String, serde_json::Value>)]
    pub spec: serde_json::Value,
}

#[utoipa::path(get, path = "/v1/graphs/{id}/dashboard", tag = "Graphs", security(("bearer" = ["guest"])),
    params(("id" = String, Path, description = "Graph ID")),
    responses(
        (status = 200, description = "The graph's saved dashboard, or null when none is saved", body = Option<Dashboard>),
        (status = 404, description = "Graph not found", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn get_dashboard(
    caller: Anyone,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<Option<Dashboard>>, Refusal> {
    let mut tx = caller.begin(&state.db).await?;
    readable(&mut tx, &caller, &id).await?;
    Ok(Json(dashboards::get(&mut tx, &id).await?))
}

#[utoipa::path(put, path = "/v1/graphs/{id}/dashboard", tag = "Graphs", security(("bearer" = ["member"])),
    params(("id" = String, Path, description = "Graph ID")),
    request_body = PutDashboardRequest,
    responses(
        (status = 200, description = "Dashboard saved", body = Dashboard),
        (status = 400, description = "The spec is not a JSON object", body = Problem, content_type = "application/problem+json"),
        (status = 404, description = "Graph not found", body = Problem, content_type = "application/problem+json"),
        (status = 413, description = "The spec is larger than a dashboard may be", body = Problem, content_type = "application/problem+json"),
    )
)]
/// The dashboard is the graph's: who may change the graph may save it.
pub async fn put_dashboard(
    caller: Member,
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(payload): Json<PutDashboardRequest>,
) -> Result<Json<Dashboard>, Refusal> {
    let serde_json::Value::Object(spec) = payload.spec else {
        return Err(Refusal::invalid("A dashboard spec is a JSON object"));
    };
    let size = serde_json::to_vec(&spec)
        .map(|v| v.len())
        .unwrap_or(usize::MAX);
    if size > MAX_SPEC_BYTES {
        return Err(Refusal::new(
            ServerCode::RequestTooLarge,
            format!("A dashboard spec is at most {MAX_SPEC_BYTES} bytes; this one is {size}"),
        ));
    }
    let mut tx = caller.begin(&state.db).await?;
    let graph = any(&mut tx, &id).await?;
    let saved = dashboards::put(
        &mut tx,
        caller.ensure(Action::Manage, &graph)?,
        spec,
        &caller.actor(),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(saved))
}

/// The routes this module serves.
pub fn router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new().routes(routes!(get_dashboard, put_dashboard))
}
