use std::sync::{Arc, Mutex};

use axum::http::{HeaderMap, Method, StatusCode, header};
use axum::{Json, Router};
use serde_json::{Value, json};

use crate::helpers::{ADMIN, EDITOR, READER, spawn_app};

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
                &app.token(READER),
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
            &app.token(ADMIN),
            json!({ "name": "Local", "base_url": url, "models": ["qwen3:32b"], "api_key": "sk-test-workspace" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{made}");
    let id = made["id"].as_str().unwrap();

    let reader = app.token(READER);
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

/// A provider that lists its models over `GET /models`, and keeps the last
/// call's `Authorization`.
async fn listing_provider() -> (String, Arc<Mutex<Option<Option<String>>>>) {
    let seen: Arc<Mutex<Option<Option<String>>>> = Default::default();
    let keep = seen.clone();
    let app = Router::new().route(
        "/v1/models",
        axum::routing::get(move |headers: HeaderMap| async move {
            *keep.lock().unwrap() = Some(headers.get(header::AUTHORIZATION).map(|v| v.to_str().unwrap().to_owned()));
            Json(json!({ "object": "list", "data": [{ "id": "qwen3:32b" }, { "id": "gpt-oss:20b" }] }))
        }),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/v1", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (url, seen)
}

/// Only an admin asks an endpoint what it serves; it says where a question
/// would go, stores nothing, and with an `id` and no key tries that
/// connection's stored key.
#[tokio::test]
async fn an_admin_discovers_the_models_with_the_stored_key_and_stores_nothing() {
    let app = spawn_app().await;
    let (url, seen) = listing_provider().await;
    let ask = json!({ "base_url": url });

    let (status, _) = app
        .send(
            Method::POST,
            "/v1/ai/connections/discover",
            &app.token(EDITOR),
            ask.clone(),
        )
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    let (status, found) = app
        .send(
            Method::POST,
            "/v1/ai/connections/discover",
            &app.token(ADMIN),
            ask.clone(),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{found}");
    assert_eq!(found["models"], json!(["gpt-oss:20b", "qwen3:32b"]));
    assert_eq!(found["local"], true);
    assert_eq!(found["to"], "127.0.0.1");
    assert!(found["latency_ms"].is_u64());
    assert_eq!(
        seen.lock().unwrap().take().unwrap(),
        None,
        "nothing stored, no key"
    );
    let (_, read) = app
        .send(
            Method::GET,
            "/v1/ai/connections",
            &app.token(READER),
            json!(null),
        )
        .await;
    assert_eq!(read["connections"], json!([]), "discovery stores nothing");

    let (_, made) = app
        .send(
            Method::POST,
            "/v1/ai/connections",
            &app.token(ADMIN),
            json!({ "name": "Local", "base_url": url, "models": ["qwen3:32b"], "api_key": "sk-test-stored" }),
        )
        .await;
    app.send(
        Method::POST,
        "/v1/ai/connections/discover",
        &app.token(ADMIN),
        json!({ "base_url": url, "id": made["id"] }),
    )
    .await;
    assert_eq!(
        seen.lock().unwrap().take().unwrap().as_deref(),
        Some("Bearer sk-test-stored")
    );
}

/// A provider no one answers at is named, not the server.
#[tokio::test]
async fn a_provider_no_one_answers_at_is_ai_unreachable() {
    let app = spawn_app().await;
    let (status, body) = app
        .send(
            Method::POST,
            "/v1/ai/connections/discover",
            &app.token(ADMIN),
            json!({ "base_url": "http://127.0.0.1:1/v1" }),
        )
        .await;
    assert_eq!(status, StatusCode::BAD_GATEWAY, "{body}");
    assert_eq!(body["code"], "ai/unreachable");
}
