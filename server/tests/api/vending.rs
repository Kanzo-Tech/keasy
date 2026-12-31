use axum::http::{Method, StatusCode};
use serde_json::json;

use crate::helpers::Direction;
use crate::helpers::{MEMBER, OWNER, TestApp, spawn_app};

async fn workspace() -> (TestApp, String) {
    let app = spawn_app().await;
    let member = app.token(MEMBER);
    app.connection("source", Direction::Source, "u-1").await;
    app.connection("sink", Direction::Sink, "u-1").await;
    app.uploads("uploads", "u-1").await;
    (app, member)
}

/// A graph's dataset is vended to read once the graph has completed and to write
/// only while it runs; a source to read, and to write where it accepts uploads;
/// the sink never as a source.
/// These are refused before any store is asked.
#[tokio::test]
async fn a_credential_is_vended_only_for_what_the_state_allows() {
    let (app, member) = workspace().await;
    let (_, graph) = app
        .send(
            Method::POST,
            "/v1/graphs",
            &member,
            json!({ "script": "x" }),
        )
        .await;
    let graph = json!({ "job": graph["id"] });
    let conflict = |code: &str| (StatusCode::CONFLICT, Some(code.to_owned()));

    assert_eq!(
        app.vend(&member, graph.clone(), "read").await,
        conflict("graph/not-completed")
    );
    assert_eq!(
        app.vend(&member, graph.clone(), "write").await,
        conflict("graph/not-running")
    );

    let sink = json!({ "connection": "sink" });
    let source = json!({ "connection": "source" });
    assert_eq!(
        app.vend(&member, sink, "read").await.0,
        StatusCode::FORBIDDEN,
        "the managed storage's outputs are reached through their graphs"
    );
    // A location is written only with WRITE FILES, as the workspace's
    // Members hold on uploads: their ask passes every check, to a storage
    // service this app has none of.
    assert_eq!(
        app.vend(&member, source.clone(), "write").await.0,
        StatusCode::FORBIDDEN
    );
    let uploads = json!({ "connection": "uploads" });
    assert_eq!(
        app.vend(&member, uploads.clone(), "write").await.0,
        StatusCode::BAD_GATEWAY
    );
    assert_eq!(
        app.vend(&app.token_in("u-3", "globex", MEMBER), uploads, "write")
            .await
            .0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        app.vend(&member, json!({ "connection": "gone" }), "read")
            .await
            .0,
        StatusCode::NOT_FOUND
    );

    // Reading is every member's, so another member meets the graph's state like
    // its creator does; writing is a Writer's, which they are not.
    let theirs = app.token_for("u-2", MEMBER);
    assert_eq!(
        app.vend(&theirs, graph.clone(), "read").await.0,
        StatusCode::CONFLICT
    );
    assert_eq!(
        app.vend(&theirs, graph.clone(), "write").await,
        (StatusCode::FORBIDDEN, Some("rbac/forbidden".to_owned()))
    );

    // A guest explores the output shared with them; a source is a member's.
    let id = graph["job"].as_str().unwrap();
    app.share(&member, id, "u-3", "reader").await;
    let guest = app.token_in("u-3", "globex", MEMBER);
    assert_eq!(
        app.vend(&guest, source.clone(), "read").await,
        (StatusCode::FORBIDDEN, Some("rbac/forbidden".to_owned()))
    );
    assert_eq!(
        app.vend(&guest, graph.clone(), "read").await,
        conflict("graph/not-completed"),
        "a guest reads the graph shared with them, once it has completed"
    );

    // A workspace owner writes every graph.
    let admin = app.token_for("u-9", OWNER);
    assert_eq!(
        app.vend(&admin, source, "read").await.0,
        StatusCode::BAD_GATEWAY,
        "refused by the store, never by role"
    );
    assert_eq!(
        app.vend(&admin, graph, "write").await,
        conflict("graph/not-running")
    );
}

/// A graph that ended has nothing left to write: `graph/ended`, not "not yet".
#[tokio::test]
async fn an_ended_graph_is_never_written() {
    let (app, member) = workspace().await;
    let id = app.running(&member).await;
    app.report(&member, &id, json!({ "status": "cancelled" }))
        .await;
    assert_eq!(
        app.vend(&member, json!({ "job": id }), "write").await,
        (StatusCode::CONFLICT, Some("graph/ended".to_owned()))
    );
}

/// What the storage service vends is what fossil's host is handed, unchanged:
/// asked for the graph's own output — `{sink}/{folder}/` — or the source's
/// location, with the caller's own token, after keasy's own check.
#[tokio::test]
async fn the_storage_service_vends_to_the_caller_for_exactly_the_scopes_location() {
    let storage = crate::helpers::fake_storage(&crate::helpers::fake_s3().await).await;
    let app = crate::helpers::spawn_app_with(crate::helpers::Options {
        storage: storage.url.clone(),
        ..crate::helpers::Options::default()
    })
    .await;
    let member = app.token(MEMBER);
    app.connection("source", Direction::Source, "u-1").await;
    app.connection("sink", Direction::Sink, "u-1").await;
    let id = app.running(&member).await;
    let (_, graph) = app
        .send(
            Method::GET,
            &format!("/v1/graphs/{id}"),
            &member,
            json!(null),
        )
        .await;
    let output = graph["output"].as_str().unwrap().to_owned();
    assert!(output.starts_with("s3://b/sink/out-"), "{output}");

    let response = app
        .client
        .post(format!("{}/v1/storage-credentials", app.address))
        .bearer_auth(&member)
        .json(&json!({ "scope": { "job": id }, "access": "write" }))
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()["cache-control"], "no-store");
    let body: serde_json::Value = response.json().await.unwrap();
    let credential = &body["storage_credentials"][0];
    assert_eq!(credential["prefix"], output);
    assert_eq!(credential["config"]["s3.session-token"], "T");

    assert_eq!(
        app.vend(&member, json!({ "connection": "source" }), "read")
            .await
            .0,
        StatusCode::OK
    );
    let asked: Vec<_> = storage
        .asked
        .lock()
        .unwrap()
        .iter()
        .map(|a| (a.location.clone(), a.access.clone(), a.token == member))
        .collect();
    assert_eq!(
        asked,
        vec![
            (output, "write".to_owned(), true),
            ("s3://b/source/".to_owned(), "read".to_owned(), true),
        ]
    );
}
