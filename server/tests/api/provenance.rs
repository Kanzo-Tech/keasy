//! Who made each resource and who changed it last, as they were named when
//! they did: the display name comes from the token at write time.

use axum::http::{Method, StatusCode};
use serde_json::json;

use crate::helpers::{MEMBER, OWNER, Options, fake_s3, fake_storage, spawn_app, spawn_app_with};
use keasy_server::domain::Direction;

/// A connection records its creator; an admin's change records the admin as
/// the one who updated it and keeps who created it.
#[tokio::test]
async fn a_connection_names_who_created_and_who_updated_it() {
    let app = spawn_app_with(Options {
        storage: fake_storage(&fake_s3().await).await.url,
        ..Options::default()
    })
    .await;
    let ana = app.token_profiled(
        "u-ana",
        MEMBER,
        json!({ "name": "Ana Duarte", "preferred_username": "ana" }),
    );
    let bruno = app.token_profiled("u-bruno", OWNER, json!({ "name": "Bruno" }));

    let (status, connection) = app
        .send(
            Method::POST,
            "/v1/connections",
            &ana,
            json!({ "name": "data", "target": { "url": "s3://b/data/" } }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{connection}");
    assert_eq!(
        connection["created_by"],
        json!({ "id": "u-ana", "name": "Ana Duarte" })
    );
    assert!(connection["created_at"].is_string());
    assert!(connection.get("updated_by").is_none(), "{connection}");

    let (status, renamed) = app
        .send(
            Method::PATCH,
            "/v1/connections/data",
            &bruno,
            json!({ "name": "people" }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{renamed}");
    assert_eq!(renamed["created_by"]["id"], "u-ana", "the creator is kept");
    assert_eq!(
        renamed["updated_by"],
        json!({ "id": "u-bruno", "name": "Bruno" })
    );
    assert!(renamed["updated_at"].is_string());

    let (_, listed) = app
        .send(Method::GET, "/v1/connections", &ana, json!(null))
        .await;
    assert_eq!(listed[0]["updated_by"]["name"], "Bruno", "{listed}");
}

/// A graph names its creator; without a name in the token, their username; and
/// without either, a placeholder rather than the `sub`.
#[tokio::test]
async fn a_graph_names_its_creator_by_name_then_username_then_a_placeholder() {
    let app = spawn_app().await;
    app.connection("sink", Direction::Sink, "u-1").await;

    for (profile, expected) in [
        (
            json!({ "name": "Ana Duarte", "preferred_username": "ana" }),
            "Ana Duarte",
        ),
        (json!({ "preferred_username": "ana" }), "ana"),
        (json!({}), "Unknown user"),
    ] {
        let token = app.token_profiled("u-ana", MEMBER, profile);
        let (status, graph) = app
            .send(
                Method::POST,
                "/v1/graphs",
                &token,
                json!({ "script": "x", "sink_connection": "sink" }),
            )
            .await;
        assert_eq!(status, StatusCode::CREATED, "{graph}");
        assert_eq!(
            graph["created_by"],
            json!({ "id": "u-ana", "name": expected })
        );
        assert!(graph["created_at"].is_string());
        assert!(graph.get("updated_by").is_none(), "{graph}");
    }
}

/// The name is the one the token carried when the row was written: a later
/// token with another name does not rename what was made.
#[tokio::test]
async fn the_name_is_kept_from_when_it_was_written() {
    let app = spawn_app().await;
    app.connection("sink", Direction::Sink, "u-1").await;
    let before = app.token_profiled("u-ana", MEMBER, json!({ "name": "Ana Duarte" }));
    let after = app.token_profiled("u-ana", MEMBER, json!({ "name": "Ana D. Silva" }));

    let (_, graph) = app
        .send(
            Method::POST,
            "/v1/graphs",
            &before,
            json!({ "script": "x", "sink_connection": "sink" }),
        )
        .await;
    let path = format!("/v1/graphs/{}", graph["id"].as_str().unwrap());
    let (_, read) = app.send(Method::GET, &path, &after, json!(null)).await;
    assert_eq!(read["created_by"]["name"], "Ana Duarte");
}

/// A dashboard names who saved it first and who saved it last.
#[tokio::test]
async fn a_dashboard_names_who_saved_it_first_and_last() {
    let app = spawn_app().await;
    app.connection("sink", Direction::Sink, "u-1").await;
    let ana = app.token_profiled("u-ana", MEMBER, json!({ "name": "Ana Duarte" }));
    let bruno = app.token_profiled("u-bruno", OWNER, json!({ "name": "Bruno" }));
    let (_, graph) = app
        .send(
            Method::POST,
            "/v1/graphs",
            &ana,
            json!({ "script": "x", "sink_connection": "sink" }),
        )
        .await;
    let path = format!("/v1/graphs/{}/dashboard", graph["id"].as_str().unwrap());

    let (status, first) = app
        .send(Method::PUT, &path, &ana, json!({ "spec": { "cards": [] } }))
        .await;
    assert_eq!(status, StatusCode::OK, "{first}");
    assert_eq!(
        first["created_by"],
        json!({ "id": "u-ana", "name": "Ana Duarte" })
    );
    assert!(first.get("updated_by").is_none(), "{first}");

    let (status, second) = app
        .send(
            Method::PUT,
            &path,
            &bruno,
            json!({ "spec": { "cards": [1] } }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{second}");
    assert_eq!(second["created_by"]["name"], "Ana Duarte");
    assert_eq!(
        second["updated_by"],
        json!({ "id": "u-bruno", "name": "Bruno" })
    );
    let (_, read) = app.send(Method::GET, &path, &ana, json!(null)).await;
    assert_eq!(read["updated_by"]["name"], "Bruno");
}

/// A graph's rules name who saved them first and who saved them last.
#[tokio::test]
async fn rules_name_who_saved_them_first_and_last() {
    let app = spawn_app().await;
    app.connection("sink", Direction::Sink, "u-1").await;
    let ana = app.token_profiled("u-ana", MEMBER, json!({ "name": "Ana Duarte" }));
    let bruno = app.token_profiled("u-bruno", OWNER, json!({ "name": "Bruno" }));
    let (_, graph) = app
        .send(
            Method::POST,
            "/v1/graphs",
            &ana,
            json!({ "script": "x", "sink_connection": "sink" }),
        )
        .await;
    let path = format!("/v1/graphs/{}/rules", graph["id"].as_str().unwrap());

    let (status, first) = app
        .send(
            Method::PUT,
            &path,
            &ana,
            json!({ "name": "r.ttl", "shapes": "" }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{first}");
    assert_eq!(
        first["created_by"],
        json!({ "id": "u-ana", "name": "Ana Duarte" })
    );
    assert!(first.get("updated_by").is_none(), "{first}");

    let (status, second) = app
        .send(
            Method::PUT,
            &path,
            &bruno,
            json!({ "name": "r.ttl", "shapes": "# admin" }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{second}");
    assert_eq!(second["created_by"]["name"], "Ana Duarte");
    assert_eq!(
        second["updated_by"],
        json!({ "id": "u-bruno", "name": "Bruno" })
    );
    let (_, read) = app.send(Method::GET, &path, &ana, json!(null)).await;
    assert_eq!(read["updated_by"]["name"], "Bruno");
}

/// What an instance declares at boot was made by the bootstrap — nobody who
/// signs in — and is owned by the workspace: every editor tests it, only an
/// admin changes it. Nobody has tested it yet: a probe is a person's.
#[tokio::test]
async fn a_declared_connection_is_the_bootstraps_and_the_workspace_owns_it() {
    let app = spawn_app().await;
    let file = tempfile::NamedTempFile::new().unwrap();
    std::fs::write(
        file.path(),
        json!({ "connections": [{ "name": "declared", "target": { "url": "s3://b/declared/" } }] })
            .to_string(),
    )
    .unwrap();
    let workspace = app.provision().await;
    keasy_server::bootstrap::ensure_declared(&app.db, workspace, file.path().to_str().unwrap())
        .await;

    let editor = app.token(MEMBER);
    let (status, declared) = app
        .send(
            Method::GET,
            "/v1/connections/declared",
            &editor,
            json!(null),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{declared}");
    assert_eq!(
        declared["created_by"],
        json!({ "id": "bootstrap", "name": "Bootstrap" })
    );
    assert_eq!(
        declared["owner"],
        json!({ "id": "workspace", "name": "Workspace" })
    );
    assert!(declared.get("validation").is_none(), "{declared}");
    assert_eq!(
        declared["can"],
        json!({ "use": true, "operate": true, "manage": false }),
        "every editor uses what the workspace owns; only an admin changes it"
    );
    let admin = app.token_for("u-9", OWNER);
    let (_, declared) = app
        .send(Method::GET, "/v1/connections/declared", &admin, json!(null))
        .await;
    assert_eq!(
        declared["can"],
        json!({ "use": true, "operate": true, "manage": true })
    );
}
