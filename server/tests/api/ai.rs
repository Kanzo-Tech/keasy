use std::sync::{Arc, Mutex};

use axum::http::{HeaderMap, Method, StatusCode, header};
use axum::{Json, Router};
use serde_json::{Value, json};

use crate::helpers::{MEMBER, OWNER, spawn_app};

/// The last call a fake provider saw: its `Authorization` and body.
type Seen = Arc<Mutex<Option<(Option<String>, Value)>>>;

/// A provider that answers every call with one completion, and keeps the last
/// call's `Authorization` and body. Its root, as an admin would enter it.
async fn fake_provider() -> (String, Seen) {
    let seen: Seen = Default::default();
    let keep = seen.clone();
    let app = Router::new().fallback(move |headers: HeaderMap, Json(body): Json<Value>| async move {
        let auth = headers
            .get(header::AUTHORIZATION)
            .map(|v| v.to_str().unwrap().to_owned());
        *keep.lock().unwrap() = Some((auth, body));
        Json(json!({ "choices": [{ "index": 0, "message": { "role": "assistant", "content": "OK" } }] }))
    });
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/v1", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (url, seen)
}

/// A model no connection serves is refused, and says so.
#[tokio::test]
async fn a_model_no_connection_serves_is_ai_not_configured() {
    let app = spawn_app().await;
    for model in ["gpt-4o-mini", "no-such-connection:gpt-4o-mini"] {
        let (status, body) = app
            .send(
                Method::POST,
                "/v1/ai/chat/completions",
                &app.token(MEMBER),
                json!({ "model": model, "messages": [{ "role": "user", "content": "hi" }] }),
            )
            .await;
        assert_eq!(status, StatusCode::CONFLICT, "{body}");
        assert_eq!(body["code"], "ai/not-configured");
    }
}

/// The admin connects an endpoint with its key; a reader's call names one of
/// its models and goes to it with the connection's key. A model the connection
/// does not offer is not called.
#[tokio::test]
async fn a_readers_call_goes_to_the_connection_it_names_with_its_key() {
    let app = spawn_app().await;
    let (url, seen) = fake_provider().await;
    let (status, made) = app
        .send(
            Method::POST,
            "/v1/ai/connections",
            &app.token(OWNER),
            json!({ "name": "Local", "base_url": url, "models": ["qwen3:32b"], "api_key": "sk-test-workspace" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{made}");
    let id = made["id"].as_str().unwrap();

    let reader = app.token(MEMBER);
    let ask = |model: String| {
        app.send(
            Method::POST,
            "/v1/ai/chat/completions",
            &reader,
            json!({ "model": model, "messages": [{ "role": "user", "content": "hi" }] }),
        )
    };
    let (status, answer) = ask(format!("{id}:qwen3:32b")).await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    assert_eq!(answer["choices"][0]["message"]["content"], "OK");
    let (auth, body) = seen.lock().unwrap().take().unwrap();
    assert_eq!(auth.as_deref(), Some("Bearer sk-test-workspace"));
    assert_eq!(body["model"], "qwen3:32b");

    let (status, _) = ask(format!("{id}:gpt-4-the-expensive-one")).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert!(seen.lock().unwrap().is_none(), "nothing was called");
}

/// A provider shaped as Anthropic's OpenAI-compatible API: chat completions
/// with the Bearer key, and a `GET /models` that refuses without the
/// `anthropic-version` header, as Anthropic's does. Counts the listings asked.
async fn anthropic_like() -> (String, Arc<Mutex<u32>>) {
    let listed: Arc<Mutex<u32>> = Default::default();
    let count = listed.clone();
    let app = Router::new()
        .route(
            "/v1/models",
            axum::routing::get(move || async move {
                *count.lock().unwrap() += 1;
                (
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "type": "error", "error": { "type": "invalid_request_error", "message": "anthropic-version: header is required" } })),
                )
            }),
        )
        .route(
            "/v1/chat/completions",
            axum::routing::post(|headers: HeaderMap, Json(body): Json<Value>| async move {
                assert_eq!(headers.get(header::AUTHORIZATION).unwrap(), "Bearer sk-ant-test");
                Json(json!({
                    "id": "x", "object": "chat.completion", "model": body["model"],
                    "choices": [{ "index": 0, "message": { "role": "assistant", "content": "OK" }, "finish_reason": "stop" }],
                }))
            }),
        );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/v1", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (url, listed)
}

/// An admin connects Claude by typing its model; a reader's question goes to
/// it, and nothing ever asks the endpoint for its list of models.
#[tokio::test]
async fn a_typed_model_is_saved_and_asked_without_listing_the_endpoints_models() {
    let app = spawn_app().await;
    let (url, listed) = anthropic_like().await;
    let (status, made) = app
        .send(
            Method::POST,
            "/v1/ai/connections",
            &app.token(OWNER),
            json!({ "name": "Claude", "base_url": url, "api_key": "sk-ant-test", "models": ["claude-sonnet-5-6"] }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{made}");
    let (status, answer) = app
        .send(
            Method::POST,
            "/v1/ai/chat/completions",
            &app.token(MEMBER),
            json!({ "model": format!("{}:claude-sonnet-5-6", made["id"].as_str().unwrap()), "messages": [{ "role": "user", "content": "hi" }] }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    assert_eq!(answer["choices"][0]["message"]["content"], "OK");
    assert_eq!(*listed.lock().unwrap(), 0, "no GET /models");
}

/// A provider no one answers at is named, not the server.
#[tokio::test]
async fn a_provider_no_one_answers_at_is_ai_unreachable() {
    let app = spawn_app().await;
    let (_, made) = app
        .send(
            Method::POST,
            "/v1/ai/connections",
            &app.token(OWNER),
            json!({ "name": "Gone", "base_url": "http://127.0.0.1:1/v1", "models": ["m"] }),
        )
        .await;
    let (status, body) = app
        .send(
            Method::POST,
            "/v1/ai/chat/completions",
            &app.token(MEMBER),
            json!({ "model": format!("{}:m", made["id"].as_str().unwrap()), "messages": [{ "role": "user", "content": "hi" }] }),
        )
        .await;
    assert_eq!(status, StatusCode::BAD_GATEWAY, "{body}");
    assert_eq!(body["code"], "ai/unreachable");
}

/// Sets the workspace's `personal_ai`, as its Owner.
async fn personal_ai(app: &crate::helpers::TestApp, on: bool) {
    let owner = app.token_for("u-owner", OWNER);
    let (_, workspace) = app
        .send(Method::GET, "/v1/workspace", &owner, json!(null))
        .await;
    let mut settings = workspace["settings"].clone();
    settings["personal_ai"] = json!(on);
    let (status, body) = app
        .send(Method::PUT, "/v1/workspace/settings", &owner, settings)
        .await;
    assert!(status.is_success(), "{body}");
}

/// A member keeps a model of their own only where the Owner lets them; a call
/// naming it goes there with their own key, sealed under their own Transit key;
/// no one else reads it or calls it, and with personal models turned off it is
/// kept but not called.
#[tokio::test]
async fn a_members_own_model_is_theirs_alone_and_runs_while_the_owner_lets_it() {
    let app = spawn_app().await;
    let (url, seen) = fake_provider().await;
    let (ana, bea) = (
        app.token_for("u-ana", MEMBER),
        app.token_for("u-bea", MEMBER),
    );
    let mine = json!({ "name": "My Claude", "base_url": url, "models": ["claude-x"], "api_key": "sk-ana-own" });

    let (status, body) = app
        .send(Method::POST, "/v1/me/ai/connections", &ana, mine.clone())
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{body}");

    personal_ai(&app, true).await;
    let (status, made) = app
        .send(Method::POST, "/v1/me/ai/connections", &ana, mine)
        .await;
    assert_eq!(status, StatusCode::CREATED, "{made}");
    assert_eq!(made["has_key"], true);
    assert!(!made.to_string().contains("sk-ana-own"));
    let id = made["id"].as_str().unwrap().to_string();

    let mut tx = app.tx("u-ana").await;
    let stored: String = sqlx::query_scalar("SELECT api_key FROM personal_ai_connections")
        .fetch_one(&mut *tx)
        .await
        .unwrap();
    drop(tx);
    assert!(stored.starts_with("vault:v1:user-u-ana:"), "{stored}");

    let (_, hers) = app
        .send(Method::GET, "/v1/me/ai/connections", &bea, json!(null))
        .await;
    assert_eq!(hers, json!({ "connections": [] }));
    let (_, workspace) = app
        .send(Method::GET, "/v1/ai/connections", &bea, json!(null))
        .await;
    assert_eq!(workspace["connections"], json!([]));

    let ask = |token: String| {
        let model = format!("{id}:claude-x");
        let app = &app;
        async move {
            app.send(
                Method::POST,
                "/v1/ai/chat/completions",
                &token,
                json!({ "model": model, "messages": [{ "role": "user", "content": "hi" }] }),
            )
            .await
        }
    };
    let (status, answer) = ask(ana.clone()).await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    let (auth, _) = seen.lock().unwrap().take().unwrap();
    assert_eq!(auth.as_deref(), Some("Bearer sk-ana-own"));

    let (status, _) = ask(bea.clone()).await;
    assert_eq!(
        status,
        StatusCode::CONFLICT,
        "another member cannot call it"
    );
    let (status, _) = app
        .send(
            Method::DELETE,
            &format!("/v1/me/ai/connections/{id}"),
            &bea,
            json!(null),
        )
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "nor remove it");

    personal_ai(&app, false).await;
    let (status, _) = ask(ana.clone()).await;
    assert_eq!(status, StatusCode::CONFLICT, "kept, not called");
    assert!(seen.lock().unwrap().is_none());
    let (_, kept) = app
        .send(Method::GET, "/v1/me/ai/connections", &ana, json!(null))
        .await;
    assert_eq!(kept["connections"][0]["id"], json!(id));
    let (status, _) = app
        .send(
            Method::DELETE,
            &format!("/v1/me/ai/connections/{id}"),
            &ana,
            json!(null),
        )
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT, "theirs to take away");
}
