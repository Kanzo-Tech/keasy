//! Who may read or change a graph, and why (#224, #226, #227, #238): the
//! graph's own Access page, the grants a Writer gives on it, and the Owner's
//! view of every grant in the workspace.
//!
//! A grant names a person by `sub`; who is behind an email is the members API's
//! to say (kanzo-ui `services/auth`), and keasy keeps only the name a token or
//! the sharer gave it. Someone keasy has not seen in the workspace is outside
//! it until a token says otherwise: shared with as a guest, Reader only, and
//! only while the Owner allows outside collaborators.

use std::collections::BTreeMap;

use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use serde::{Deserialize, Serialize};
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use crate::authentication::permission::{Action, Authorized};
use crate::authentication::role::{GraphAccess, Member, Owner, Role};
use crate::database::Tx;
use crate::domain::Graph;
use crate::error::{Problem, Refusal};
use crate::graphs::grants::{self, Everyone};
use crate::graphs::{any, readable};
use crate::startup::AppState;
use crate::workspaces::{self, Known};

/// Where someone's role on a graph comes from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, utoipa::ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum Because {
    /// They own the graph.
    Owner,
    /// They are an Owner of the workspace: Writer of every graph.
    WorkspaceOwner,
    /// The workspace's default access for Members.
    Default,
    /// A grant on this graph.
    Grant,
}

/// A person, as the workspace knows them.
#[derive(Debug, Clone, Serialize, utoipa::ToSchema)]
pub struct Principal {
    /// Their Keycloak `sub`.
    pub id: String,
    pub name: String,
}

/// One person's role on the graph, and where it comes from.
#[derive(Debug, Clone, Serialize, utoipa::ToSchema)]
pub struct AccessEntry {
    pub principal: Principal,
    pub role: GraphAccess,
    pub because: Because,
    /// Outside the workspace: a guest.
    pub external: bool,
}

/// What the caller may do on the Access page.
#[derive(Debug, Serialize, utoipa::ToSchema)]
pub struct AccessCan {
    /// Give and take grants on the graph: a Writer's.
    pub share: bool,
    /// Share it with someone outside the workspace: a Writer's, while the
    /// Owner allows outside collaborators.
    pub share_outside: bool,
}

/// Everyone who may read the graph, by name, each with their role and why.
#[derive(Debug, Serialize, utoipa::ToSchema)]
pub struct GraphAccessView {
    pub entries: Vec<AccessEntry>,
    pub can: AccessCan,
}

/// A grant asked for.
#[derive(Debug, Deserialize, utoipa::ToSchema)]
#[serde(deny_unknown_fields)]
pub struct GrantRequest {
    /// `reader` or `writer`; `writer` only to a member.
    pub role: GraphAccess,
    /// What to call them until their own token says: the name the members API
    /// gave. Kept only for someone the workspace has not seen.
    pub name: String,
}

/// Everyone the workspace has seen, with their role there, by name.
async fn people(tx: &mut Tx) -> Result<Vec<(String, String, Option<Role>)>, Refusal> {
    let rows: Vec<(String, String, Option<String>)> =
        sqlx::query_as("SELECT sub, name, role FROM people ORDER BY lower(name), sub")
            .fetch_all(&mut **tx)
            .await
            .map_err(crate::database::DbError::from)?;
    Ok(rows
        .into_iter()
        .map(|(sub, name, role)| (sub, name, role.and_then(|r| r.parse().ok())))
        .collect())
}

/// Everyone who may read `graph`, worked out as `Caller::access` works out
/// the caller's own: the Owners, the graph's owner, the Members by default
/// and by grant, and the guests by grant.
async fn entries(
    tx: &mut Tx,
    graph: &Graph,
    default: GraphAccess,
) -> Result<Vec<AccessEntry>, Refusal> {
    let granted: BTreeMap<String, GraphAccess> = grants::on(tx, &graph.id)
        .await?
        .into_iter()
        .map(|g| (g.sub, g.role))
        .collect();
    let mut entries = Vec::new();
    for (sub, name, role) in people(tx).await? {
        let grant = granted.get(&sub).copied().unwrap_or_default();
        let owns = !graph.owner.is_workspace() && graph.owner.id == sub;
        let (access, because) = match role {
            Some(Role::Owner) => (GraphAccess::Writer, Because::WorkspaceOwner),
            Some(Role::Member) if owns => (GraphAccess::Writer, Because::Owner),
            Some(Role::Member) if grant > default => (grant, Because::Grant),
            Some(Role::Member) => (default, Because::Default),
            None => (grant.min(GraphAccess::Reader), Because::Grant),
        };
        if access > GraphAccess::None {
            entries.push(AccessEntry {
                principal: Principal { id: sub, name },
                role: access,
                because,
                external: role.is_none(),
            });
        }
    }
    Ok(entries)
}

#[utoipa::path(get, path = "/v1/graphs/{id}/access", tag = "Access", security(("bearer" = ["member"])),
    params(("id" = String, Path, description = "Graph ID")),
    responses(
        (status = 200, description = "Everyone who may read the graph, with their role and why", body = GraphAccessView),
        (status = 403, description = "The graph is not shared with the caller (`rbac/forbidden`)", body = Problem, content_type = "application/problem+json"),
        (status = 404, description = "Graph not found", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn get_access(
    caller: Member,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<GraphAccessView>, Refusal> {
    let mut tx = caller.begin(&state.db).await?;
    let graph = readable(&mut tx, &caller, &id).await?;
    let entries = entries(&mut tx, &graph, caller.settings.default_graph_access).await?;
    let share = caller.may(Action::Manage, &graph);
    Ok(Json(GraphAccessView {
        entries,
        can: AccessCan {
            share,
            share_outside: share && caller.settings.outside_collaborators,
        },
    }))
}

#[utoipa::path(put, path = "/v1/graphs/{id}/grants/{sub}", tag = "Access", security(("bearer" = ["member"])),
    params(
        ("id" = String, Path, description = "Graph ID"),
        ("sub" = String, Path, description = "The person's Keycloak `sub`"),
    ),
    request_body = GrantRequest,
    responses(
        (status = 204, description = "Granted, replacing what they held"),
        (status = 400, description = "Writer, or `none`, to someone outside the workspace (`data.field` is `role`)", body = Problem, content_type = "application/problem+json"),
        (status = 403, description = "Not a Writer of the graph, or someone outside the workspace while the Owner allows no outside collaborators (`rbac/forbidden`)", body = Problem, content_type = "application/problem+json"),
        (status = 404, description = "Graph not found", body = Problem, content_type = "application/problem+json"),
    )
)]
/// A Writer shares the graph: a Member, as Reader or Writer above the
/// workspace's default; someone outside, as Reader only, and only while the
/// Owner allows outside collaborators.
pub async fn put_grant(
    caller: Member,
    State(state): State<AppState>,
    Path((id, sub)): Path<(String, String)>,
    Json(request): Json<GrantRequest>,
) -> Result<StatusCode, Refusal> {
    if request.role == GraphAccess::None {
        return Err(Refusal::invalid_field(
            "role",
            "a grant is reader or writer; DELETE takes one away",
        ));
    }
    let mut tx = caller.begin(&state.db).await?;
    let graph = any(&mut tx, &id).await?;
    let may = caller.ensure(Action::Manage, &graph)?;
    let outside = match workspaces::known(&mut tx, &sub).await? {
        Known::Seen(Some(_)) => false,
        Known::Seen(None) => true,
        Known::Unknown => {
            let name = request.name.trim();
            if name.is_empty() {
                return Err(Refusal::invalid_field("name", "who is this grant for?"));
            }
            workspaces::introduce(&mut tx, &sub, name).await?;
            true
        }
    };
    if outside {
        if !caller.settings.outside_collaborators {
            return Err(Refusal::forbidden(
                "This workspace does not share graphs with people outside it",
            ));
        }
        if request.role == GraphAccess::Writer {
            return Err(Refusal::invalid_field(
                "role",
                "someone outside the workspace reads a graph and never writes it",
            ));
        }
    }
    grants::put(&mut tx, &may, &sub, request.role, &caller.actor()).await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(delete, path = "/v1/graphs/{id}/grants/{sub}", tag = "Access", security(("bearer" = ["member"])),
    params(
        ("id" = String, Path, description = "Graph ID"),
        ("sub" = String, Path, description = "The person's Keycloak `sub`"),
    ),
    responses(
        (status = 204, description = "Their grant is gone, if they had one"),
        (status = 403, description = "Not a Writer of the graph (`rbac/forbidden`)", body = Problem, content_type = "application/problem+json"),
        (status = 404, description = "Graph not found", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn delete_grant(
    caller: Member,
    State(state): State<AppState>,
    Path((id, sub)): Path<(String, String)>,
) -> Result<StatusCode, Refusal> {
    let mut tx = caller.begin(&state.db).await?;
    let graph = any(&mut tx, &id).await?;
    let may = caller.ensure(Action::Manage, &graph)?;
    grants::delete(&mut tx, &may, &sub).await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

/// What `GET /v1/grants` lists.
#[derive(Debug, Default, Deserialize, utoipa::IntoParams)]
#[into_params(parameter_in = Query)]
pub struct GrantsQuery {
    /// Only people outside the workspace.
    #[serde(default)]
    pub external: bool,
}

/// One graph a person holds a grant on.
#[derive(Debug, Serialize, utoipa::ToSchema)]
pub struct GrantedGraph {
    pub id: String,
    pub name: Option<String>,
    pub role: GraphAccess,
}

/// Every grant one person holds in the workspace.
#[derive(Debug, Serialize, utoipa::ToSchema)]
pub struct PersonGrants {
    pub sub: String,
    pub name: String,
    pub external: bool,
    pub graphs: Vec<GrantedGraph>,
}

#[utoipa::path(get, path = "/v1/grants", tag = "Access", security(("bearer" = ["owner"])),
    params(GrantsQuery),
    responses((status = 200, description = "Every grant in the workspace, by person and graph", body = Vec<PersonGrants>))
)]
/// The Owner's view across graphs: who holds what beyond the default, for
/// Members and guests alike, or for guests alone.
pub async fn list_grants(
    caller: Owner,
    State(state): State<AppState>,
    Query(query): Query<GrantsQuery>,
) -> Result<Json<Vec<PersonGrants>>, Refusal> {
    let mut tx = caller.begin(&state.db).await?;
    let mut people: Vec<PersonGrants> = Vec::new();
    for grant in grants::all(&mut tx, query.external).await? {
        let graph = GrantedGraph {
            id: grant.graph_id,
            name: grant.graph_name,
            role: grant.role,
        };
        match people.last_mut() {
            Some(last) if last.sub == grant.sub => last.graphs.push(graph),
            _ => people.push(PersonGrants {
                sub: grant.sub,
                name: grant.name,
                external: grant.external,
                graphs: vec![graph],
            }),
        }
    }
    Ok(Json(people))
}

#[utoipa::path(delete, path = "/v1/grants/{sub}", tag = "Access", security(("bearer" = ["owner"])),
    params(("sub" = String, Path, description = "The person's Keycloak `sub`")),
    responses((status = 204, description = "Every grant they held is gone"))
)]
/// The Owner takes someone off every graph at once.
pub async fn delete_grants(
    caller: Owner,
    State(state): State<AppState>,
    Path(sub): Path<String>,
) -> Result<StatusCode, Refusal> {
    let mut tx = caller.begin(&state.db).await?;
    grants::delete_all(&mut tx, &Authorized::<Everyone>::of(&caller)?, &sub).await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

pub fn router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(get_access))
        .routes(routes!(put_grant, delete_grant))
        .routes(routes!(list_grants))
        .routes(routes!(delete_grants))
}
