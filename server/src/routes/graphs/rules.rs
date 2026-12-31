//! A graph's rules — one SHACL shapes graph, a Turtle file — read, and
//! replaced whole with the file's name by the member who owns the graph.

use axum::Json;
use axum::extract::{Path, State};
use rudof_rdf::rdf_core::RDFFormat;
use rudof_rdf::rdf_impl::ReaderMode;
use serde::Deserialize;
use shacl::ir::IRSchema;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use crate::authentication::permission::Action;
use crate::authentication::role::{Anyone, Member};
use crate::domain::Rules;
use crate::error::{Problem, Refusal, ServerCode};
use crate::graphs::{any, readable, rules};
use crate::startup::AppState;

/// The most a saved shapes graph may weigh, in UTF-8 bytes of Turtle: the
/// dashboard's cap. Hand-written constraints, a few hundred shapes at most,
/// not data.
pub const MAX_SHAPES_BYTES: usize = 256 * 1024;

#[derive(Debug, Deserialize, utoipa::ToSchema)]
pub struct PutRulesRequest {
    /// The file's name, as the member dropped it: a name, not a path.
    pub name: String,
    /// The shapes graph, `text/turtle`, stored as sent once rudof reads it as
    /// a SHACL shapes graph.
    pub shapes: String,
}

#[utoipa::path(get, path = "/v1/graphs/{id}/rules", tag = "Graphs", security(("bearer" = ["guest"])),
    params(("id" = String, Path, description = "Graph ID")),
    responses(
        (status = 200, description = "The graph's rules, or null when none are saved", body = Option<Rules>),
        (status = 404, description = "Graph not found", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn get_rules(
    caller: Anyone,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<Option<Rules>>, Refusal> {
    let mut tx = caller.begin(&state.db).await?;
    readable(&mut tx, &caller, &id).await?;
    Ok(Json(rules::get(&mut tx, &id).await?))
}

#[utoipa::path(put, path = "/v1/graphs/{id}/rules", tag = "Graphs", security(("bearer" = ["member"])),
    params(("id" = String, Path, description = "Graph ID")),
    request_body = PutRulesRequest,
    responses(
        (status = 200, description = "Rules saved", body = Rules),
        (status = 400, description = "`name` is not a file's name: `request/invalid` on the field `name`", body = Problem, content_type = "application/problem+json"),
        (status = 404, description = "Graph not found", body = Problem, content_type = "application/problem+json"),
        (status = 413, description = "The shapes graph is larger than a graph's rules may be", body = Problem, content_type = "application/problem+json"),
        (status = 422, description = "rudof refused the shapes graph: `rules/refused`, placed by `line` and `column` when it is not Turtle", body = Problem, content_type = "application/problem+json"),
    )
)]
/// The rules are the graph's: who may change the graph may save them.
pub async fn put_rules(
    caller: Member,
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(payload): Json<PutRulesRequest>,
) -> Result<Json<Rules>, Refusal> {
    let size = payload.shapes.len();
    if size > MAX_SHAPES_BYTES {
        return Err(Refusal::new(
            ServerCode::RequestTooLarge,
            format!("A graph's rules are at most {MAX_SHAPES_BYTES} bytes; these are {size}"),
        ));
    }
    named(&payload.name)?;
    read(&payload.shapes)?;
    let mut tx = caller.begin(&state.db).await?;
    let graph = any(&mut tx, &id).await?;
    let saved = rules::put(
        &mut tx,
        caller.ensure(Action::Manage, &graph)?,
        &payload.name,
        &payload.shapes,
        &caller.actor(),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(saved))
}

/// The longest file name the common file systems keep, in bytes.
const MAX_NAME_BYTES: usize = 255;

/// Refuse a name no file could have: empty, longer than a file system keeps,
/// or holding a path separator or a control character. Download saves the
/// rules under it.
fn named(name: &str) -> Result<(), Refusal> {
    if name.is_empty()
        || name.len() > MAX_NAME_BYTES
        || name
            .chars()
            .any(|c| c == '/' || c == '\\' || c.is_control())
    {
        return Err(Refusal::invalid_field(
            "name",
            format!("{name:?} is not a file's name"),
        ));
    }
    Ok(())
}

/// The base a rules file's relative IRIs resolve against, here and in the
/// browser (`RULES_BASE` in the web's `rules-validation.ts`): a rules file is
/// text with no address of its own, so `<#S>` needs one to be an IRI at all.
const RULES_BASE: &str = "string://";

/// Refuse what rudof would: the shapes graph is read as the browser reads it
/// (Turtle, relative IRIs against [`RULES_BASE`]) and compiled, so a document
/// every reader of the graph would fail on is never saved.
fn read(shapes: &str) -> Result<(), Refusal> {
    let Err(error) = IRSchema::from_str(
        shapes,
        &RDFFormat::Turtle,
        Some(RULES_BASE),
        &ReaderMode::Strict,
    ) else {
        return Ok(());
    };
    // rudof's error carries no position: the Turtle is read once more, leniently
    // (what is an IRI is rudof's to judge), only to place a syntax error.
    let syntax = oxttl::TurtleParser::new()
        .lenient()
        .for_slice(shapes.as_bytes())
        .find_map(Result::err);
    let mut refusal = match &syntax {
        Some(syntax) => Refusal::field(ServerCode::RulesRefused, "shapes", syntax.to_string()),
        None => Refusal::field(ServerCode::RulesRefused, "shapes", error.to_string()),
    };
    if let Some(at) = syntax.map(|s| s.location().start) {
        refusal.body.data.line = Some(at.line + 1);
        refusal.body.data.column = Some(at.column + 1);
    }
    Err(refusal)
}

/// The routes this module serves.
pub fn router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new().routes(routes!(get_rules, put_rules))
}
