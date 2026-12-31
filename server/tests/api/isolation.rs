//! One server, every workspace: the path names which, the token admits the
//! caller there, and nothing of one workspace is seen from another (#235, #241).

use crate::helpers::Direction;
use axum::http::{Method, StatusCode};
use serde_json::json;

use crate::helpers::{MEMBER, TestApp, good, mint, org_id, spawn_app};

/// `GET {root}/{org}{path}` with `token`: the status and the body.
async fn get(app: &TestApp, org: &str, path: &str, token: &str) -> (StatusCode, serde_json::Value) {
    let response = app
        .client
        .get(format!("{}/{org}{path}", app.root))
        .bearer_auth(token)
        .send()
        .await
        .unwrap();
    let status = response.status();
    (status, response.json().await.unwrap_or(json!(null)))
}

/// A person in two organizations reaches each workspace by its path, with the
/// role the token gives them there, and sees only that workspace's rows.
#[tokio::test]
async fn a_person_in_two_organizations_sees_each_workspace_apart() {
    let app = spawn_app().await;
    // Owner in acme, member in globex.
    let both = mint(&app.realm, good(&app.realm));
    app.connection("sink", Direction::Sink, "u-1").await;
    let id = app.submitted(&both).await;

    let (status, acme) = get(&app, "acme", "/v1/workspace", &both).await;
    assert_eq!(status, StatusCode::OK, "{acme}");
    assert_eq!(
        (&acme["alias"], &acme["role"], &acme["id"]),
        (&json!("acme"), &json!("owner"), &json!(org_id("acme")))
    );
    let (status, globex) = get(&app, "globex", "/v1/workspace", &both).await;
    assert_eq!(status, StatusCode::OK, "{globex}");
    assert_eq!(
        (&globex["alias"], &globex["role"], &globex["id"]),
        (&json!("globex"), &json!("member"), &json!(org_id("globex")))
    );

    let (_, listed) = get(&app, "acme", "/v1/graphs", &both).await;
    assert_eq!(listed.as_array().map(Vec::len), Some(1));
    let (_, listed) = get(&app, "globex", "/v1/graphs", &both).await;
    assert_eq!(listed, json!([]), "acme's graph is not globex's");
    let (status, _) = get(&app, "globex", &format!("/v1/graphs/{id}"), &both).await;
    assert_eq!(status, StatusCode::NOT_FOUND, "nor is it found by id there");
    let (_, connections) = get(&app, "globex", "/v1/external-locations", &both).await;
    assert!(
        connections
            .as_array()
            .unwrap()
            .iter()
            .all(|c| c["name"] != "sink"),
        "{connections}"
    );
}

/// The path does not admit anyone: a member of globex who names acme's path is
/// refused, and a path that names no workspace is not one.
#[tokio::test]
async fn the_path_names_the_workspace_and_the_token_admits_the_caller() {
    let app = spawn_app().await;
    let globex = app.token_in("u-2", "globex", MEMBER);

    assert_eq!(
        app.answer(Method::GET, "/v1/graphs", Some(&globex)).await,
        (StatusCode::FORBIDDEN, Some("rbac/no-membership".to_owned()))
    );
    let (status, body) = get(&app, "nowhere", "/v1/graphs", &globex).await;
    assert_eq!(
        (status, body["code"].as_str()),
        (StatusCode::FORBIDDEN, Some("rbac/no-membership"))
    );
    let response = app
        .client
        .get(format!("{}/v1/graphs", app.root))
        .bearer_auth(&globex)
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::NOT_FOUND);
}
