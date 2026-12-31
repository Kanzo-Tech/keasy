//! The permission matrix (`docs/design/permissions.md`) cell by cell, where a
//! cell turns on the object rather than the route: who owns it, and whether it
//! and what they were granted on it. What turns on the route alone is
//! `authorization.rs`.

use axum::http::{Method, StatusCode};
use serde_json::json;

use crate::helpers::Direction;
use crate::helpers::{
    MEMBER, OWNER, Options, TestApp, fake_s3, fake_storage, spawn_app, spawn_app_with,
};

/// A workspace whose storage answers, with a credential and an external
/// location the instance declared — owned by the workspace, as the seeded
/// ones are.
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
            "credentials": [{ "name": "cred", "aws": { "role_arn": "arn:aws:iam::1:role/keasy" } }],
            "external_locations": [{ "name": "data", "url": "s3://b/data/", "credential": "cred" }],
        })
        .to_string(),
    )
    .unwrap();
    let workspace = app.provision().await;
    keasy_server::bootstrap::ensure_declared(&app.db, workspace, file.path().to_str().unwrap())
        .await;
    app
}

/// Testing a location does not change it: an Owner tests what the workspace
/// owns, the report names them, and the location is not marked as updated by
/// them. A Member reads it, and changes nothing.
#[tokio::test]
async fn an_owner_tests_what_the_workspace_owns_and_the_report_names_them() {
    let app = seeded().await;
    let member = app.token_profiled("u-2", MEMBER, json!({ "name": "Bruno" }));
    let owner = app.token_profiled("u-9", OWNER, json!({ "name": "Olga" }));
    let path = "/v1/external-locations/data";

    let (status, before) = app.send(Method::GET, path, &member, json!(null)).await;
    assert_eq!(status, StatusCode::OK, "{before}");
    assert_eq!(before["owner"]["id"], "workspace");
    assert_eq!(
        before["can"],
        json!({ "read_files": true, "write_files": false, "manage": false })
    );
    let (status, _) = app
        .send(Method::POST, &format!("{path}/test"), &member, json!(null))
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN, "a test is an Owner's");

    let (status, report) = app
        .send(Method::POST, &format!("{path}/test"), &owner, json!(null))
        .await;
    assert_eq!(status, StatusCode::OK, "{report}");
    assert_eq!(report["by"], json!({ "id": "u-9", "name": "Olga" }));
    let (_, after) = app.send(Method::GET, path, &member, json!(null)).await;
    assert_eq!(after["validation"]["by"]["id"], "u-9");
    assert!(
        after.get("updated_by").is_none(),
        "a test is not an update: {after}"
    );

    let (status, body) = app
        .send(Method::PATCH, path, &member, json!({ "name": "renamed" }))
        .await;
    assert_eq!(
        (status, body["code"].as_str()),
        (StatusCode::FORBIDDEN, Some("rbac/forbidden")),
        "the workspace's is an Owner's to change"
    );
    let (status, renamed) = app
        .send(Method::PATCH, path, &owner, json!({ "name": "people" }))
        .await;
    assert_eq!(status, StatusCode::OK, "{renamed}");
    assert_eq!(
        renamed["owner"]["id"], "workspace",
        "a change keeps the owner"
    );
}

/// What lies under a location is a member's to read: a member lists it, and a
/// guest — who holds a graph shared with them and nothing else here — is
/// refused it, as they are refused the location itself.
#[tokio::test]
async fn a_guest_is_refused_a_locations_files() {
    let app = seeded().await;
    let member = app.token_for("u-2", MEMBER);
    let guest = app.token_in("u-3", "globex", MEMBER);

    let (status, body) = app
        .send(
            Method::GET,
            "/v1/external-locations/data/files",
            &member,
            json!(null),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    for path in [
        "/v1/external-locations/data/files",
        "/v1/external-locations/data",
    ] {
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

/// An Owner makes an external location, owns what they make, and its first
/// test is theirs; a Member is refused making one.
#[tokio::test]
async fn an_owner_makes_a_location_and_owns_it() {
    let app = seeded().await;
    let request = json!({ "name": "more", "url": "s3://b/more/", "credential": "cred" });
    let (status, _) = app
        .send(
            Method::POST,
            "/v1/external-locations",
            &app.token_for("u-2", MEMBER),
            request.clone(),
        )
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, body) = app
        .send(
            Method::POST,
            "/v1/external-locations",
            &app.token_for("u-9", OWNER),
            request,
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    assert_eq!(body["owner"]["id"], "u-9", "who makes a location owns it");
    assert_eq!(body["validation"]["by"]["id"], "u-9");
    assert_eq!(
        body["can"],
        json!({ "read_files": true, "write_files": true, "manage": true })
    );
}
