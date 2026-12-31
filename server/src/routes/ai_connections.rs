//! The workspace's AI connections, as an admin sets them and every member reads
//! them: which models Ask and the assistant may call, and where a question to
//! each goes. And a member's own, under `/v1/me`, where the Owner turned
//! personal models on: the same requests and answers, seen by that member alone.

use std::net::IpAddr;
use std::time::Duration;

use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::IntoResponse;
use secrecy::{ExposeSecret, SecretString};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use crate::ai_connections::{self, AiConnection, Models, MyModels, NewAiConnection, Scope};
use crate::authentication::permission::Authorized;
use crate::authentication::role::{Caller, Member, Owner};
use crate::configuration::AiHosts;
use crate::domain::Actor;
use crate::error::{Problem, Refusal, ServerCode};
use crate::startup::AppState;

/// One connection as anyone may see it: never its key, only whether there is
/// one; and where a question to it goes, found as it is read.
#[derive(Debug, Serialize, ToSchema)]
pub struct AiConnectionView {
    pub id: String,
    pub name: String,
    pub base_url: String,
    pub has_key: bool,
    /// The models offered, as the provider names them.
    pub models: Vec<String>,
    /// Whether the endpoint is on the server's own network: its host resolves
    /// to loopback, private or link-local addresses alone.
    pub local: bool,
    /// Who receives a question that is not local: the endpoint's host.
    pub to: String,
    pub updated_by: Actor,
    pub updated_at: String,
}

/// The workspace's connections, and the rows of each query any model reads.
#[derive(Debug, Serialize, ToSchema)]
pub struct AiSettings {
    pub connections: Vec<AiConnectionView>,
    /// The rows of each query a model reads; the person sees them all.
    pub rows: u32,
}

/// A member's own connections.
#[derive(Debug, Serialize, ToSchema)]
pub struct MyAiConnections {
    pub connections: Vec<AiConnectionView>,
}

/// A connection as an admin, or a member for themselves, stores it.
#[derive(Debug, Deserialize, ToSchema)]
pub struct AiConnectionRequest {
    /// What it is called in the model picker: *Ollama*, *Anthropic*.
    pub name: String,
    /// The root of an OpenAI-compatible API, `http` or `https`.
    #[schema(format = "uri")]
    pub base_url: String,
    /// The key the provider takes. Left out, the stored one is kept; empty, it
    /// is called with none, as a local Ollama is.
    #[serde(default)]
    #[schema(value_type = Option<String>, format = Password, write_only)]
    pub api_key: Option<SecretString>,
    /// The models offered, typed as the provider names them (`claude-sonnet-5-6`,
    /// `qwen3:32b`). Typed, not listed from the endpoint: a provider's
    /// `GET /models` is not one shape — Anthropic's takes `x-api-key` and
    /// `anthropic-version`, not the Bearer key its chat completions take — and
    /// Ángel, connecting Claude, would rather write the name (2026-12-29).
    pub models: Vec<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct SetRowsRequest {
    #[schema(minimum = 1, maximum = 1000)]
    pub rows: u32,
}

/// The longest name, and model name, taken: a provider's are far shorter.
const NAME_MAX: usize = 80;
const MODEL_MAX: usize = 200;
/// The most models one connection offers: a picker of more is a search.
const MODELS_MAX: usize = 100;

/// `raw` as the root every call is sent under: an `http` or `https` URL with no
/// query, fragment or credentials of its own, on a host the deployment allows,
/// without its trailing `/`.
pub(crate) fn base_url(raw: &str, hosts: &AiHosts) -> Result<String, Refusal> {
    let trimmed = raw.trim();
    let url = url::Url::parse(trimmed)
        .map_err(|e| Refusal::invalid_field("base_url", format!("not a URL: {e}")))?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err(Refusal::invalid_field("base_url", "only http and https"));
    }
    if url.query().is_some() || url.fragment().is_some() {
        return Err(Refusal::invalid_field(
            "base_url",
            "a root, with no query or fragment",
        ));
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(Refusal::invalid_field(
            "base_url",
            "the key goes in api_key, not the URL",
        ));
    }
    if !hosts.allows(&url) {
        return Err(Refusal::invalid_field(
            "base_url",
            format!(
                "keasy's server may not call {}: whoever runs the server adds it to KEASY_AI_HOSTS",
                url.host_str().unwrap_or_default()
            ),
        ));
    }
    Ok(trimmed.trim_end_matches('/').to_string())
}

fn name(raw: &str) -> Result<String, Refusal> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.chars().count() > NAME_MAX {
        return Err(Refusal::invalid_field(
            "name",
            format!("1 to {NAME_MAX} characters"),
        ));
    }
    Ok(trimmed.to_string())
}

fn models(raw: &[String]) -> Result<Vec<String>, Refusal> {
    let mut models: Vec<String> = Vec::new();
    for model in raw.iter().map(|m| m.trim()) {
        if model.is_empty() || model.chars().count() > MODEL_MAX {
            return Err(Refusal::invalid_field(
                "models",
                format!("each 1 to {MODEL_MAX} characters"),
            ));
        }
        if !models.iter().any(|m| m == model) {
            models.push(model.to_string());
        }
    }
    if models.is_empty() || models.len() > MODELS_MAX {
        return Err(Refusal::invalid_field(
            "models",
            format!("1 to {MODELS_MAX} models"),
        ));
    }
    Ok(models)
}

/// A key as a request gives it: `None` left out, `Some(None)` emptied.
fn given(key: Option<SecretString>) -> Option<Option<SecretString>> {
    key.map(|k| {
        let k = k.expose_secret().trim();
        (!k.is_empty()).then(|| SecretString::from(k))
    })
}

/// Whether `ip` is on this network: loopback, private (RFC 1918, RFC 4193) or
/// link-local, and nothing routed beyond it.
fn on_this_network(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => v4.is_loopback() || v4.is_private() || v4.is_link_local(),
        IpAddr::V6(v6) => match v6.to_ipv4_mapped() {
            Some(v4) => on_this_network(IpAddr::V4(v4)),
            None => v6.is_loopback() || v6.is_unique_local() || v6.is_unicast_link_local(),
        },
    }
}

/// How long a name may take to resolve before the endpoint is said to leave.
const RESOLVE: Duration = Duration::from_secs(2);

/// Where a question to `base_url` goes: `(local, to)`. Local only when every
/// address its host resolves to is on this network, as the server, which makes
/// the call, sees it; a name that does not resolve, or resolves anywhere else,
/// is a question that leaves, named by its host. Never local on a guess: Open
/// WebUI has its admin declare *Local* or *External*, and a declaration can be
/// wrong where a resolution is what the call will do.
pub(crate) async fn place(base_url: &str) -> (bool, String) {
    let Ok(url) = url::Url::parse(base_url) else {
        return (false, base_url.to_string());
    };
    let host = url.host_str().unwrap_or_default().to_string();
    let port = url.port_or_known_default().unwrap_or(443);
    let to = host
        .trim_start_matches('[')
        .trim_end_matches(']')
        .to_string();
    let addresses = match to.parse::<IpAddr>() {
        Ok(ip) => vec![ip],
        Err(_) => tokio::time::timeout(RESOLVE, tokio::net::lookup_host((to.as_str(), port)))
            .await
            .ok()
            .and_then(Result::ok)
            .map(|found| found.map(|a| a.ip()).collect())
            .unwrap_or_default(),
    };
    let local = !addresses.is_empty() && addresses.into_iter().all(on_this_network);
    (local, to)
}

async fn view(c: AiConnection) -> AiConnectionView {
    let (local, to) = place(&c.base_url).await;
    AiConnectionView {
        has_key: c.sealed_key.is_some(),
        id: c.id,
        name: c.name,
        base_url: c.base_url,
        models: c.models,
        local,
        to,
        updated_by: c.updated_by,
        updated_at: c.updated_at,
    }
}

fn not_found() -> Refusal {
    Refusal::new(
        ServerCode::AiConnectionNotFound,
        "No AI connection has that id",
    )
}

#[utoipa::path(get, path = "/v1/ai/connections", tag = "AI", security(("bearer" = ["member"])),
    responses((status = 200, description = "The workspace's connections, each with where a question to it goes; never a key", body = AiSettings))
)]
/// Every member reads which models their Ask and assistant may run on.
pub async fn get_ai_settings(
    caller: Member,
    State(state): State<AppState>,
) -> Result<Json<AiSettings>, Refusal> {
    let (stored, rows) = {
        let mut tx = caller.begin(&state.db).await?;
        (
            ai_connections::list::<Models>(&mut tx).await?,
            ai_connections::rows(&mut tx).await?,
        )
    };
    let connections = futures::future::join_all(stored.into_iter().map(view)).await;
    Ok(Json(AiSettings { connections, rows }))
}

async fn store<S: Scope>(
    state: &AppState,
    caller: &Caller,
    may: Authorized<S>,
    id: &str,
    request: AiConnectionRequest,
    existing: Option<AiConnection>,
) -> Result<AiConnectionView, Refusal> {
    let by = &caller.actor();
    let name = name(&request.name)?;
    let base_url = base_url(&request.base_url, &state.ai_hosts)?;
    let models = models(&request.models)?;
    // A new key is sealed before anything is stored: with the secrets service
    // down, nothing changes and whoever stores it is told why.
    let sealed_key = match given(request.api_key) {
        Some(Some(key)) => Some(state.secrets.seal(&S::key(caller), &key).await?),
        Some(None) => None,
        None => existing.and_then(|c| c.sealed_key),
    };
    let mut tx = caller.begin(&state.db).await?;
    ai_connections::put(
        &mut tx,
        &may,
        id,
        &NewAiConnection {
            name: &name,
            base_url: &base_url,
            sealed_key: sealed_key.as_deref(),
            models: &models,
        },
        by,
    )
    .await?;
    let stored = ai_connections::get::<S>(&mut tx, id)
        .await?
        .ok_or_else(Refusal::internal)?;
    tx.commit().await?;
    Ok(view(stored).await)
}

#[utoipa::path(post, path = "/v1/ai/connections", tag = "AI", security(("bearer" = ["owner"])),
    request_body = AiConnectionRequest,
    responses(
        (status = 201, description = "Stored, the key sealed", body = AiConnectionView),
        (status = 400, description = "No name, not an http(s) root, a host the deployment does not allow, or no model", body = Problem, content_type = "application/problem+json"),
        (status = 503, description = "A key given while the secrets service does not answer (`secrets/unavailable`): nothing is stored", body = Problem, content_type = "application/problem+json"),
    )
)]
/// An Owner connects an endpoint; every member may pick its models.
pub async fn create_ai_connection(
    caller: Owner,
    State(state): State<AppState>,
    Json(request): Json<AiConnectionRequest>,
) -> Result<impl IntoResponse, Refusal> {
    let id = uuid::Uuid::new_v4().to_string();
    let may = Authorized::<Models>::of(&caller)?;
    let view = store(&state, &caller, may, &id, request, None).await?;
    Ok((StatusCode::CREATED, Json(view)))
}

#[utoipa::path(put, path = "/v1/ai/connections/{id}", tag = "AI", security(("bearer" = ["owner"])),
    params(("id" = String, Path, description = "The connection's id")),
    request_body = AiConnectionRequest,
    responses(
        (status = 200, description = "Stored, the key sealed", body = AiConnectionView),
        (status = 400, description = "No name, not an http(s) root, a host the deployment does not allow, or no model", body = Problem, content_type = "application/problem+json"),
        (status = 404, description = "No such connection", body = Problem, content_type = "application/problem+json"),
        (status = 503, description = "A key given while the secrets service does not answer (`secrets/unavailable`): nothing is stored", body = Problem, content_type = "application/problem+json"),
    )
)]
/// An Owner changes a connection; left out, its key is kept.
pub async fn update_ai_connection(
    caller: Owner,
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(request): Json<AiConnectionRequest>,
) -> Result<Json<AiConnectionView>, Refusal> {
    let may = Authorized::<Models>::of(&caller)?;
    let existing = ai_connections::get::<Models>(&mut caller.begin(&state.db).await?, &id)
        .await?
        .ok_or_else(not_found)?;
    Ok(Json(
        store(&state, &caller, may, &id, request, Some(existing)).await?,
    ))
}

#[utoipa::path(delete, path = "/v1/ai/connections/{id}", tag = "AI", security(("bearer" = ["owner"])),
    params(("id" = String, Path, description = "The connection's id")),
    responses(
        (status = 204, description = "Removed, key and all"),
        (status = 404, description = "No such connection", body = Problem, content_type = "application/problem+json"),
    )
)]
/// An Owner removes a connection; a member who had picked one of its models
/// is offered the rest.
pub async fn delete_ai_connection(
    caller: Owner,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<StatusCode, Refusal> {
    let mut tx = caller.begin(&state.db).await?;
    if ai_connections::delete(&mut tx, &Authorized::<Models>::of(&caller)?, &id).await? {
        tx.commit().await?;
        Ok(StatusCode::NO_CONTENT)
    } else {
        Err(not_found())
    }
}

#[utoipa::path(put, path = "/v1/ai/rows", tag = "AI", security(("bearer" = ["owner"])),
    request_body = SetRowsRequest,
    responses(
        (status = 204, description = "Stored"),
        (status = 400, description = "Not from 1 to 1000", body = Problem, content_type = "application/problem+json"),
    )
)]
/// An Owner sets how many rows of each query a model reads, whichever model.
pub async fn set_ai_rows(
    caller: Owner,
    State(state): State<AppState>,
    Json(request): Json<SetRowsRequest>,
) -> Result<StatusCode, Refusal> {
    if !(1..=ai_connections::ROWS_MAX).contains(&request.rows) {
        return Err(Refusal::invalid_field(
            "rows",
            format!("from 1 to {}", ai_connections::ROWS_MAX),
        ));
    }
    let mut tx = caller.begin(&state.db).await?;
    ai_connections::set_rows(&mut tx, &Authorized::<Models>::of(&caller)?, request.rows).await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(get, path = "/v1/me/ai/connections", tag = "AI", security(("bearer" = ["member"])),
    responses((status = 200, description = "The caller's own connections, each with where a question to it goes; never a key", body = MyAiConnections))
)]
/// A member reads their own connections, kept whether or not personal models
/// are on now: Ask and the assistant use them only while they are.
pub async fn get_my_ai_connections(
    caller: Member,
    State(state): State<AppState>,
) -> Result<Json<MyAiConnections>, Refusal> {
    let stored = ai_connections::list::<MyModels>(&mut caller.begin(&state.db).await?).await?;
    let connections = futures::future::join_all(stored.into_iter().map(view)).await;
    Ok(Json(MyAiConnections { connections }))
}

#[utoipa::path(post, path = "/v1/me/ai/connections", tag = "AI", security(("bearer" = ["member"])),
    request_body = AiConnectionRequest,
    responses(
        (status = 201, description = "Stored, the key sealed under the caller's own key", body = AiConnectionView),
        (status = 400, description = "No name, not an http(s) root, a host the deployment does not allow, or no model", body = Problem, content_type = "application/problem+json"),
        (status = 403, description = "The Owner has not turned on personal models (`rbac/forbidden`)", body = Problem, content_type = "application/problem+json"),
        (status = 503, description = "A key given while the secrets service does not answer (`secrets/unavailable`): nothing is stored", body = Problem, content_type = "application/problem+json"),
    )
)]
/// A member connects an endpoint for themselves alone.
pub async fn create_my_ai_connection(
    caller: Member,
    State(state): State<AppState>,
    Json(request): Json<AiConnectionRequest>,
) -> Result<impl IntoResponse, Refusal> {
    let id = uuid::Uuid::new_v4().to_string();
    let may = Authorized::<MyModels>::of(&caller)?;
    let view = store(&state, &caller, may, &id, request, None).await?;
    Ok((StatusCode::CREATED, Json(view)))
}

#[utoipa::path(put, path = "/v1/me/ai/connections/{id}", tag = "AI", security(("bearer" = ["member"])),
    params(("id" = String, Path, description = "The connection's id")),
    request_body = AiConnectionRequest,
    responses(
        (status = 200, description = "Stored, the key sealed under the caller's own key", body = AiConnectionView),
        (status = 400, description = "No name, not an http(s) root, a host the deployment does not allow, or no model", body = Problem, content_type = "application/problem+json"),
        (status = 403, description = "The Owner has not turned on personal models (`rbac/forbidden`)", body = Problem, content_type = "application/problem+json"),
        (status = 404, description = "No such connection of the caller's", body = Problem, content_type = "application/problem+json"),
        (status = 503, description = "A key given while the secrets service does not answer (`secrets/unavailable`): nothing is stored", body = Problem, content_type = "application/problem+json"),
    )
)]
/// A member changes one of their connections; left out, its key is kept.
pub async fn update_my_ai_connection(
    caller: Member,
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(request): Json<AiConnectionRequest>,
) -> Result<Json<AiConnectionView>, Refusal> {
    let may = Authorized::<MyModels>::of(&caller)?;
    let existing = ai_connections::get::<MyModels>(&mut caller.begin(&state.db).await?, &id)
        .await?
        .ok_or_else(not_found)?;
    Ok(Json(
        store(&state, &caller, may, &id, request, Some(existing)).await?,
    ))
}

#[utoipa::path(delete, path = "/v1/me/ai/connections/{id}", tag = "AI", security(("bearer" = ["member"])),
    params(("id" = String, Path, description = "The connection's id")),
    responses(
        (status = 204, description = "Removed, key and all"),
        (status = 404, description = "No such connection of the caller's", body = Problem, content_type = "application/problem+json"),
    )
)]
/// A member removes one of their connections, whether or not personal models
/// are on now: what they stored stays theirs to take away.
pub async fn delete_my_ai_connection(
    caller: Member,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<StatusCode, Refusal> {
    let mut tx = caller.begin(&state.db).await?;
    // Their own rows alone, by the table's policy: removing needs no Owner's leave.
    if ai_connections::delete(&mut tx, &Authorized::new(MyModels), &id).await? {
        tx.commit().await?;
        Ok(StatusCode::NO_CONTENT)
    } else {
        Err(not_found())
    }
}

pub fn router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(get_ai_settings, create_ai_connection))
        .routes(routes!(update_ai_connection, delete_ai_connection))
        .routes(routes!(set_ai_rows))
        .routes(routes!(get_my_ai_connections, create_my_ai_connection))
        .routes(routes!(update_my_ai_connection, delete_my_ai_connection))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_loopback_or_private_endpoint_is_local_and_anything_else_is_named_by_its_host() {
        for url in [
            "http://localhost:11434/v1",
            "http://127.0.0.1:1234/v1",
            "http://192.168.1.20:11434/v1",
            "http://10.0.0.5/v1",
            "http://[::1]:8000/v1",
            "http://[fd00::5]/v1",
        ] {
            assert!(place(url).await.0, "{url} is on this network");
        }
        let (local, to) = place("https://8.8.8.8/v1").await;
        assert!(!local);
        assert_eq!(to, "8.8.8.8");
        // A name that does not resolve is never said to be local.
        let (local, to) = place("https://no-such-host.invalid/v1").await;
        assert!(!local);
        assert_eq!(to, "no-such-host.invalid");
    }

    #[test]
    fn models_are_trimmed_once_each_and_never_none() {
        assert_eq!(
            models(&[" a ".into(), "a".into(), "b".into()]).unwrap(),
            ["a", "b"]
        );
        assert!(models(&[]).is_err());
        assert!(models(&["".into()]).is_err());
    }
}
