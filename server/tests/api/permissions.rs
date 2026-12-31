//! The permission matrix (`docs/design/permissions.md`) cell by cell, where a
//! cell turns on the object rather than the route: who owns it, and whether it
//! is the sink. What turns on the route alone is `authorization.rs`.

use axum::http::{Method, StatusCode};
use serde_json::json;

use crate::helpers::{
    MEMBER, OWNER, Options, TestApp, fake_s3, fake_storage, spawn_app, spawn_app_with,
};
use keasy_server::domain::Direction;

/// A workspace whose storage answers, with a source the instance declared —
/// owned by the workspace, as the seeded ones are.
async fn seeded() -> TestApp {
    let app = spawn_app_with(Options {
        storage: fake_storage(&fake_s3().await).await.url,
        ..Options::default()
    })
    .await;
    let file = tempfile::NamedTempFile::new().unwrap();
    std::fs::write(
        file.path(),
        json!({
            "connections": [{ "name": "data", "target": { "url": "s3://b/data/" } }],
        })
        .to_string(),
    )
    .unwrap();
    let workspace = app.provision().await;
    keasy_server::bootstrap::ensure_declared(&app.db, workspace, file.path().to_str().unwrap())
        .await;
    app
}

/// Testing operates a connection, it does not change it: any
/// editor tests what the workspace owns, the report names them, and the
/// resource is not marked as updated by them. Changing it stays an admin's.
#[tokio::test]
async fn an_editor_tests_what_the_workspace_owns_and_the_report_names_them() {
    let app = seeded().await;
    let editor = app.token_profiled("u-2", MEMBER, json!({ "name": "Bruno" }));

    for (resource, path) in [("connection", "/v1/connections/data")] {
        let (status, before) = app.send(Method::GET, path, &editor, json!(null)).await;
        assert_eq!(status, StatusCode::OK, "{before}");
        assert_eq!(before["owner"]["id"], "workspace", "{resource}");
        assert_eq!(
            before["can"],
            json!({ "use": true, "operate": true, "manage": false }),
            "{resource}"
        );

        let (status, report) = app
            .send(
                Method::POST,
                &format!("{path}/validate"),
                &editor,
                json!(null),
            )
            .await;
        assert_eq!(status, StatusCode::OK, "{resource}: {report}");
        assert_eq!(
            report["by"],
            json!({ "id": "u-2", "name": "Bruno" }),
            "{resource}"
        );

        let (_, after) = app.send(Method::GET, path, &editor, json!(null)).await;
        assert_eq!(after["validation"]["by"]["id"], "u-2", "{resource}");
        assert!(
            after.get("updated_by").is_none(),
            "{resource}: a test is not an update: {after}"
        );

        let (status, body) = app
            .send(Method::PATCH, path, &editor, json!({ "name": "renamed" }))
            .await;
        assert_eq!(
            (status, body["code"].as_str()),
            (StatusCode::FORBIDDEN, Some("rbac/forbidden")),
            "{resource}: the workspace's is an admin's to change"
        );
    }

    let admin = app.token_for("u-9", OWNER);
    let (status, renamed) = app
        .send(
            Method::PATCH,
            "/v1/connections/data",
            &admin,
            json!({ "name": "people" }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{renamed}");
    assert_eq!(
        renamed["owner"]["id"], "workspace",
        "a change keeps the owner"
    );
}

/// What lies under a source is a member's to use: a member lists it, and a
/// guest — who holds a graph shared with them and nothing else here — is
/// refused it, as they are refused the connection itself.
#[tokio::test]
async fn a_guest_is_refused_a_sources_files() {
    let app = seeded().await;
    let member = app.token_for("u-2", MEMBER);
    let guest = app.token_in("u-3", "globex", MEMBER);

    let (status, body) = app
        .send(
            Method::GET,
            "/v1/connections/data/files",
            &member,
            json!(null),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    for path in ["/v1/connections/data/files", "/v1/connections/data"] {
        let (status, body) = app.send(Method::GET, path, &guest, json!(null)).await;
        assert_eq!(
            (status, body["code"].as_str()),
            (StatusCode::FORBIDDEN, Some("rbac/no-membership")),
            "{path}"
        );
    }
}

/// Running is operating: a member the graph was shared with as Writer runs,
/// and runs again, a graph they do not own, without taking it. Stopping that
/// run is its runner's, the owner's or a workspace owner's — not a member's
/// who only reads it, and who runs nothing.
#[tokio::test]
async fn a_writer_reruns_anothers_graph_and_its_owner_may_stop_it() {
    let app = spawn_app().await;
    let owner = app.token_for("u-1", MEMBER);
    let runner = app.token_for("u-2", MEMBER);
    let bystander = app.token_for("u-3", MEMBER);
    app.connection("sink", Direction::Sink, "u-1").await;
    let id = app.submitted(&owner).await;
    // Seen by the workspace first: a sub it has never seen is someone from
    // outside, who is shared a graph to read and never to write.
    app.send(Method::GET, "/v1/graphs", &runner, json!(null))
        .await;
    app.share(&owner, &id, "u-2", "writer").await;

    let (status, graph) = app.run(&runner, &id).await;
    assert_eq!(status, StatusCode::OK, "{graph}");
    assert_eq!(
        (
            graph["runner"]["id"].as_str(),
            graph["owner"]["id"].as_str()
        ),
        (Some("u-2"), Some("u-1"))
    );
    assert_eq!(
        graph["can"],
        json!({ "use": true, "operate": true, "manage": true })
    );

    let stop_path = format!("/v1/graphs/{id}/stop");
    let (status, body) = app
        .send(Method::POST, &stop_path, &bystander, json!(null))
        .await;
    assert_eq!(
        (status, body["code"].as_str()),
        (StatusCode::FORBIDDEN, Some("rbac/forbidden"))
    );
    let (_, seen) = app
        .send(
            Method::GET,
            &format!("/v1/graphs/{id}"),
            &owner,
            json!(null),
        )
        .await;
    assert_eq!(seen["can_stop"], true, "the owner may stop another's run");
    let (status, stopping) = app
        .send(Method::POST, &stop_path, &owner, json!(null))
        .await;
    assert_eq!(
        (status, stopping["cancel_requested"].as_bool()),
        (StatusCode::OK, Some(true))
    );
    let (status, _) = app
        .report(&runner, &id, json!({ "status": "cancelled" }))
        .await;
    assert_eq!(status, StatusCode::OK);

    let (status, _) = app.run(&bystander, &id).await;
    assert_eq!(status, StatusCode::FORBIDDEN, "a reader runs nothing");
    let (status, again) = app.run(&runner, &id).await;
    assert_eq!(status, StatusCode::OK, "{again}");
    assert_eq!(again["runner"]["id"], "u-2", "run again by its writer");
}

/// A connection is a location and nothing else: any editor makes one, owns
/// what they make, and its first test is theirs.
#[tokio::test]
async fn an_editor_makes_a_connection_and_owns_it() {
    let app = seeded().await;
    let editor = app.token_for("u-2", MEMBER);
    let (status, body) = app
        .send(
            Method::POST,
            "/v1/connections",
            &editor,
            json!({ "name": "more", "target": { "url": "s3://b/more/" } }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    assert_eq!(body["owner"]["id"], "u-2", "who makes a connection owns it");
    assert_eq!(body["validation"]["by"]["id"], "u-2");
    assert_eq!(
        body["can"],
        json!({ "use": true, "operate": true, "manage": true })
    );
}
