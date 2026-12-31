//! The managed storage: where keasy writes graphs, set in Settings › General.

use axum::Json;
use axum::extract::State;
use axum::response::IntoResponse;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use crate::authentication::permission::Authorized;
use crate::authentication::role::{Member, Owner};
use crate::domain::ManagedStorage;
use crate::error::{Problem, Refusal, ServerCode};
use crate::external_locations::{Holder, location, managed, named};
use crate::startup::AppState;
use crate::workspaces::Settings;

#[utoipa::path(get, path = "/v1/managed-storage", tag = "External locations", security(("bearer" = ["member"])),
    responses(
        (status = 200, description = "The managed storage: a read-write external location, a path within it, and the prefix graphs land under", body = ManagedStorage),
        (status = 409, description = "The workspace has none set (`graph/no-managed-storage`)", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn get_managed_storage(
    caller: Member,
    State(state): State<AppState>,
) -> Result<impl IntoResponse, Refusal> {
    let mut tx = caller.begin(&state.db).await?;
    let (name, path) = managed::get(&mut tx).await?.ok_or_else(none)?;
    let at = named(&mut tx, Holder::NOBODY, &name).await?;
    Ok(Json(managed::view(&name, &path, &location(&at)?)))
}

fn none() -> Refusal {
    Refusal::new(
        ServerCode::GraphNoManagedStorage,
        "The workspace has no managed storage: an Owner sets one in Settings",
    )
}

#[utoipa::path(put, path = "/v1/managed-storage", tag = "External locations", security(("bearer" = ["owner"])),
    request_body = ManagedStorage,
    responses(
        (status = 200, description = "Stored. Graphs created from now on land under it; those before stay where they are", body = ManagedStorage),
        (status = 400, description = "No such external location, a read-only one, or a path that is misspelled (`data.field`)", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn put_managed_storage(
    caller: Owner,
    State(state): State<AppState>,
    Json(request): Json<ManagedStorage>,
) -> Result<impl IntoResponse, Refusal> {
    let may = Authorized::<Settings>::of(&caller)?;
    let path = managed::path(&request.path).map_err(|e| Refusal::invalid_field("path", e))?;
    let mut tx = caller.begin(&state.db).await?;
    let at = named(&mut tx, Holder::NOBODY, &request.external_location)
        .await
        .map_err(|_| {
            Refusal::invalid_field(
                "external_location",
                format!(
                    "no external location is named {:?}",
                    request.external_location
                ),
            )
        })?;
    if at.read_only {
        return Err(Refusal::invalid_field(
            "external_location",
            format!(
                "{:?} is read-only: graphs are written to the managed storage",
                at.name
            ),
        ));
    }
    managed::put(&mut tx, may, &at.name, &path).await?;
    tx.commit().await?;
    Ok(Json(managed::view(&at.name, &path, &location(&at)?)))
}

/// The routes this module serves.
pub fn router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new().routes(routes!(get_managed_storage, put_managed_storage))
}
