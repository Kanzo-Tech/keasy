use axum::http::{Method, StatusCode};
use serde_json::{Value, json};

use crate::helpers::{MEMBER, ORG, OWNER, Options, org_id, spawn_app, spawn_app_with};

/// The key goes in and never comes out: not in a store's answer, not in a read,
/// and no response schema has a field to carry one. A member learns only that
/// there is one.
#[tokio::test]
async fn no_response_carries_the_key() {
    let app = spawn_app().await;
    let (status, set) = app
        .send(
            Method::POST,
            "/v1/ai/connections",
            &app.token(OWNER),
            json!({ "name": "OpenAI", "base_url": "https://api.openai.com/v1", "models": ["gpt-4o-mini"], "api_key": "sk-top-secret" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{set}");
    let (_, read) = app
        .send(
            Method::GET,
            "/v1/ai/connections",
            &app.token(MEMBER),
            json!(null),
        )
        .await;
    assert_eq!(read["connections"][0]["has_key"], true, "{read}");
    for body in [set, read] {
        assert!(!body.to_string().contains("sk-top-secret"), "{body}");
        assert!(!body.to_string().contains("api_key"), "{body}");
    }

    let spec = serde_json::to_value(keasy_server::startup::openapi()).unwrap();
    for view in ["AiConnectionView", "AiSettings"] {
        let schema = spec["components"]["schemas"][view].to_string();
        for marker in ["writeOnly", "password", "api_key"] {
            assert!(
                !schema.contains(marker),
                "{view} mentions {marker}: {schema}"
            );
        }
    }
}

/// A workspace starts with none; an admin connects two, every member reads
/// them with where each sends a question, and removing one leaves the other.
#[tokio::test]
async fn an_admin_connects_endpoints_every_member_reads_and_each_is_removed_alone() {
    let app = spawn_app().await;
    let (admin, reader) = (app.token(OWNER), app.token(MEMBER));
    let (_, none) = app
        .send(Method::GET, "/v1/ai/connections", &reader, json!(null))
        .await;
    assert_eq!(none, json!({ "connections": [], "rows": 100 }));

    let (_, local) = app
        .send(
            Method::POST,
            "/v1/ai/connections",
            &admin,
            json!({ "name": " Ollama ", "base_url": " http://127.0.0.1:11434/v1/ ", "models": [" qwen3:32b ", "qwen3:32b"] }),
        )
        .await;
    let (_, cloud) = app
        .send(
            Method::POST,
            "/v1/ai/connections",
            &admin,
            json!({ "name": "Example", "base_url": "https://a.example/v1", "models": ["m1"], "api_key": "sk-1" }),
        )
        .await;
    assert_eq!(local["name"], "Ollama");
    assert_eq!(local["base_url"], "http://127.0.0.1:11434/v1");
    assert_eq!(local["models"], json!(["qwen3:32b"]));
    assert_eq!(
        (&local["local"], &local["to"]),
        (&json!(true), &json!("127.0.0.1"))
    );
    assert_eq!(
        (&cloud["local"], &cloud["to"]),
        (&json!(false), &json!("a.example"))
    );

    let (_, read) = app
        .send(Method::GET, "/v1/ai/connections", &reader, json!(null))
        .await;
    let names: Vec<&Value> = read["connections"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| &c["name"])
        .collect();
    assert_eq!(names, [&json!("Example"), &json!("Ollama")]);

    let id = cloud["id"].as_str().unwrap();
    let (status, _) = app
        .send(
            Method::DELETE,
            &format!("/v1/ai/connections/{id}"),
            &admin,
            json!(null),
        )
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, gone) = app
        .send(
            Method::DELETE,
            &format!("/v1/ai/connections/{id}"),
            &admin,
            json!(null),
        )
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(gone["code"], "ai/connection-not-found");
    let (_, read) = app
        .send(Method::GET, "/v1/ai/connections", &reader, json!(null))
        .await;
    assert_eq!(read["connections"].as_array().unwrap().len(), 1);
}

/// Changing a connection keeps its key unless a new one is sent; an empty one
/// leaves it with none, as a local Ollama takes.
#[tokio::test]
async fn leaving_the_key_out_keeps_it_and_an_empty_one_removes_it() {
    let app = spawn_app().await;
    let admin = app.token(OWNER);
    let (_, made) = app
        .send(Method::POST, "/v1/ai/connections", &admin, json!({ "name": "A", "base_url": "https://a.example/v1", "models": ["m1"], "api_key": "sk-1" }))
        .await;
    let path = format!("/v1/ai/connections/{}", made["id"].as_str().unwrap());
    let (_, kept) = app
        .send(
            Method::PUT,
            &path,
            &admin,
            json!({ "name": "A", "base_url": "https://a.example/v1", "models": ["m2"] }),
        )
        .await;
    assert_eq!(kept["models"], json!(["m2"]));
    assert_eq!(kept["has_key"], true, "{kept}");
    let (_, removed) = app.send(Method::PUT, &path, &admin, json!({ "name": "A", "base_url": "https://a.example/v1", "models": ["m2"], "api_key": "" })).await;
    assert_eq!(removed["has_key"], false, "{removed}");
}

/// Only a name, an http(s) root and a model are taken, each refusal on its
/// field; and only an admin stores anything.
#[tokio::test]
async fn only_a_name_an_http_root_and_a_model_are_taken_and_only_from_an_admin() {
    let app = spawn_app().await;
    let admin = app.token(OWNER);
    let ok = json!({ "name": "A", "base_url": "https://a.example/v1", "models": ["m"] });
    let (status, _) = app
        .send(
            Method::POST,
            "/v1/ai/connections",
            &app.token(MEMBER),
            ok.clone(),
        )
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let with = |key: &str, value: Value| {
        let mut body = ok.clone();
        body[key] = value;
        body
    };
    for (body, field) in [
        (with("name", json!("  ")), "name"),
        (with("base_url", json!("not a url")), "base_url"),
        (with("base_url", json!("ftp://a.example/v1")), "base_url"),
        (
            with("base_url", json!("https://a.example/v1?x=1")),
            "base_url",
        ),
        (
            with("base_url", json!("https://user:sk@a.example/v1")),
            "base_url",
        ),
        (with("models", json!([])), "models"),
        (with("models", json!(["  "])), "models"),
    ] {
        let (status, refusal) = app
            .send(Method::POST, "/v1/ai/connections", &admin, body)
            .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{refusal}");
        assert_eq!(refusal["code"], "request/invalid", "{refusal}");
        assert_eq!(refusal["data"]["field"], field, "{refusal}");
    }
    let (_, none) = app
        .send(Method::GET, "/v1/ai/connections", &admin, json!(null))
        .await;
    assert_eq!(none["connections"], json!([]));
}

/// The deployment names the hosts a model may live on (`KEASY_AI_HOSTS`): an
/// admin cannot point the server anywhere else, and the refusal names the
/// host and who can allow it.
#[tokio::test]
async fn a_host_the_deployment_does_not_list_is_refused_by_name() {
    let app = spawn_app().await;
    let (status, body) = app
        .send(
            Method::POST,
            "/v1/ai/connections",
            &app.token(OWNER),
            json!({ "name": "metadata", "base_url": "http://169.254.169.254/latest", "models": ["m"] }),
        )
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    let said = body.to_string();
    assert!(
        said.contains("169.254.169.254")
            && said.contains("whoever runs the server adds it to KEASY_AI_HOSTS"),
        "{body}"
    );
}

/// The rows each query sends are the workspace's, from 1 to 1000.
#[tokio::test]
async fn an_admin_sets_the_rows_every_model_reads() {
    let app = spawn_app().await;
    let admin = app.token(OWNER);
    let (status, _) = app
        .send(Method::PUT, "/v1/ai/rows", &admin, json!({ "rows": 40 }))
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (_, read) = app
        .send(
            Method::GET,
            "/v1/ai/connections",
            &app.token(MEMBER),
            json!(null),
        )
        .await;
    assert_eq!(read["rows"], 40);
    let (status, _) = app
        .send(Method::PUT, "/v1/ai/rows", &admin, json!({ "rows": 0 }))
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

/// The key is sealed by the secrets service under the workspace's own key: the
/// row keeps the ciphertext it answered, never the key.
#[tokio::test]
async fn the_row_keeps_what_the_secrets_service_sealed_under_the_workspaces_key() {
    let app = spawn_app().await;
    let (status, _) = app
        .send(
            Method::POST,
            "/v1/ai/connections",
            &app.token(OWNER),
            json!({ "name": "OpenAI", "base_url": "https://api.openai.com/v1", "models": ["m"], "api_key": "sk-top-secret" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let mut tx = app.tx("u-test").await;
    let stored: String = sqlx::query_scalar("SELECT api_key FROM ai_connections")
        .fetch_one(&mut *tx)
        .await
        .unwrap();
    assert!(
        stored.starts_with(&format!("vault:v1:ws-{}:", org_id(ORG))),
        "{stored}"
    );
    assert!(!stored.contains("sk-top-secret"));
}

/// With the secrets service down only what needs a key waits: a key is not
/// stored and the owner is told why, while a connection without one is stored,
/// every connection is listed, and nothing else is refused.
#[tokio::test]
async fn without_the_secrets_service_only_what_needs_a_key_waits() {
    let app = spawn_app_with(Options {
        secrets_down: true,
        ..Options::default()
    })
    .await;
    let owner = app.token(OWNER);
    let (status, body) = app
        .send(
            Method::POST,
            "/v1/ai/connections",
            &owner,
            json!({ "name": "OpenAI", "base_url": "https://api.openai.com/v1", "models": ["m"], "api_key": "sk-1" }),
        )
        .await;
    assert_eq!(
        (status, body["code"].as_str()),
        (StatusCode::SERVICE_UNAVAILABLE, Some("secrets/unavailable"))
    );
    let (status, _) = app
        .send(
            Method::POST,
            "/v1/ai/connections",
            &owner,
            json!({ "name": "Ollama", "base_url": "http://ollama:11434/v1", "models": ["qwen3"] }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let (status, read) = app
        .send(
            Method::GET,
            "/v1/ai/connections",
            &app.token(MEMBER),
            json!(null),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let names: Vec<_> = read["connections"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| c["name"].clone())
        .collect();
    assert_eq!(names, [json!("Ollama")], "the refused key stored nothing");
}
