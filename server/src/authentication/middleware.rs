use axum::extract::{Request, State};
use axum::http::Uri;
use axum::middleware::Next;
use axum::response::Response;

use super::role::{AccessToken, Role, WorkspaceRef, WorkspaceSettings};
use super::token::{Claims, TokenError, bearer};
use crate::error::Refusal;
use crate::startup::AppState;

/// The workspace a request names, by alias: the first segment of its path,
/// `/acme/v1/graphs`, taken off before routing by [`address`].
///
/// One server serves every workspace (#235), and the web forwards each request
/// to `KEASY_API_URL/<alias>`, the alias read from the host the person is on
/// (`<alias>.<domain>`). The path is a hint and the token is the authority: a
/// request is served in `acme` only if the token names the person a member of
/// acme, or a graph there was shared with them. The design's later step, one
/// token per workspace (#242, M10), leaves the token naming one organization;
/// until then it names every organization the person belongs to, and the path
/// says which one this request is for.
#[derive(Clone, Debug)]
pub struct Addressed(pub String);

/// Take the workspace off the front of the path: `/acme/v1/graphs` is
/// `/v1/graphs` in workspace `acme`. A path that starts with a route of its own
/// (`/v1`, `/healthz`) names none, and is left as it came.
pub fn address(mut request: Request) -> Request {
    let path = request.uri().path();
    let Some((alias, rest)) = path
        .strip_prefix('/')
        .and_then(|p| p.split_once('/'))
        .filter(|(first, _)| !matches!(*first, "v1" | "healthz"))
    else {
        return request;
    };
    let well_formed = !alias.is_empty()
        && alias
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
    if !well_formed {
        return request;
    }
    let alias = alias.to_string();
    let rest = match request.uri().query() {
        Some(query) => format!("/{rest}?{query}"),
        None => format!("/{rest}"),
    };
    let Ok(uri) = rest.parse::<Uri>() else {
        return request;
    };
    *request.uri_mut() = uri;
    request.extensions_mut().insert(Addressed(alias));
    request
}

/// Inserted into request extensions by [`bearer_required`]: who the caller is,
/// and what they are in the workspace the request addresses, which the
/// extractors of `role` read.
#[derive(Clone, Debug)]
pub struct AuthenticatedUser {
    /// The Keycloak `sub`.
    pub user_id: String,
    /// What to call them where their work is shown ([`Claims::display_name`]).
    /// Personal data: stored with what they write, never logged.
    pub name: String,
    /// The token itself, to forward to the storage service.
    pub token: AccessToken,
    /// Whether the request names a workspace.
    pub addressed: bool,
    /// The workspace the request names, or `None` when it names none or one
    /// that does not exist.
    pub workspace: Option<Here>,
}

/// What the caller is in the workspace a request names.
#[derive(Clone, Debug)]
pub struct Here {
    pub workspace: WorkspaceRef,
    /// Their role there; `None` outside it.
    pub role: Option<Role>,
    /// Outside it, whether a graph there was shared with them.
    pub guest: bool,
    pub settings: WorkspaceSettings,
}

/// Every protected route's front door: a verified bearer token, or nothing.
/// The role comes from the token itself, so it is as fresh as the token.
pub async fn bearer_required(
    State(state): State<AppState>,
    mut request: Request,
    next: Next,
) -> Result<Response, Refusal> {
    let token = bearer(request.headers()).ok_or(TokenError::Missing)?;
    let claims = state.auth.verify(token).await?;
    let token = AccessToken::from(token);
    let span = tracing::Span::current();
    span.record("user_id", claims.sub.as_str());

    let addressed = request.extensions().get::<Addressed>().is_some();
    let workspace = match request.extensions().get::<Addressed>() {
        None => None,
        Some(Addressed(alias)) => {
            span.record("org", alias.as_str());
            here(&state, &claims, alias).await?
        }
    };
    if let Some(here) = &workspace {
        span.record("roles", here.role.map_or("", Role::name));
    }
    request.extensions_mut().insert(AuthenticatedUser {
        name: claims.display_name(),
        user_id: claims.sub,
        token,
        addressed,
        workspace,
    });
    Ok(next.run(request).await)
}

/// What `claims` make of the person in workspace `alias`: a member, as the
/// token says (the workspace provisioned on its first member); a guest, when a
/// graph there was shared with them; or nobody there, `role: None`. `None` for
/// a workspace that does not exist, which a stranger cannot tell from one that
/// does: either is no membership.
async fn here(state: &AppState, claims: &Claims, alias: &str) -> Result<Option<Here>, Refusal> {
    let (id, role) = match claims.membership(alias, state.auth.client_id()) {
        Some((id, roles)) => {
            if state.db.provision(id, alias).await? {
                tracing::info!(workspace = alias, "workspace provisioned");
                if let Some(path) = &state.bootstrap_file {
                    crate::bootstrap::ensure_declared(&state.db, id, path).await;
                }
            }
            (id, Role::from_claim(roles.iter().map(String::as_str)))
        }
        None => match state.db.workspace_of(alias).await? {
            Some(id) => (id, None),
            None => return Ok(None),
        },
    };
    let mut tx = state.db.begin(id, &claims.sub).await?;
    let settings = crate::workspaces::settings(&mut tx).await?;
    let guest = role.is_none() && crate::graphs::grants::any_for(&mut tx, &claims.sub).await?;
    if role.is_some() || guest {
        crate::workspaces::seen(&mut tx, &claims.sub, &claims.display_name(), role).await?;
    }
    tx.commit().await?;
    Ok(Some(Here {
        workspace: WorkspaceRef {
            id,
            alias: alias.to_string(),
        },
        role,
        guest,
        settings,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;

    fn addressed(uri: &str) -> (String, Option<String>) {
        let request = address(Request::get(uri).body(Body::empty()).unwrap());
        (
            request.uri().to_string(),
            request.extensions().get::<Addressed>().map(|a| a.0.clone()),
        )
    }

    #[test]
    fn the_workspace_is_the_first_segment_and_comes_off_before_routing() {
        assert_eq!(
            addressed("/acme/v1/graphs?x=1"),
            ("/v1/graphs?x=1".into(), Some("acme".into()))
        );
        assert_eq!(addressed("/v1/graphs"), ("/v1/graphs".into(), None));
        assert_eq!(addressed("/healthz/ready"), ("/healthz/ready".into(), None));
        assert_eq!(
            addressed("/Acme/v1/graphs"),
            ("/Acme/v1/graphs".into(), None)
        );
        assert_eq!(addressed("/acme"), ("/acme".into(), None));
    }
}
