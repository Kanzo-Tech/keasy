//! Sharing a graph: with a member, as Reader or Writer above the workspace's
//! default; with someone outside, as Reader only and only while the workspace's
//! owner allows outside collaborators (#238). What a guest sees is what was
//! shared with them and nothing else.

use crate::helpers::Direction;
use axum::http::{Method, StatusCode};
use serde_json::json;

use crate::helpers::{MEMBER, OWNER, spawn_app};

/// A guest — a member of globex shown one of acme's graphs — lists that graph
/// and reads it, as Reader, and is refused every other route of acme's.
#[tokio::test]
async fn a_guest_sees_only_what_was_shared_with_them_and_only_to_read() {
    let app = spawn_app().await;
    let member = app.token(MEMBER);
    let guest = app.token_in("u-g", "globex", MEMBER);
    app.connection("sink", Direction::Sink, "u-1").await;
    let shared = app.submitted(&member).await;
    let _unshared = app.submitted(&member).await;

    let (status, body) = app
        .send(
            Method::PUT,
            &format!("/v1/graphs/{shared}/grants/u-g"),
            &member,
            json!({ "role": "writer", "name": "Gus" }),
        )
        .await;
    assert_eq!(
        (status, body["data"]["field"].as_str()),
        (StatusCode::BAD_REQUEST, Some("role")),
        "someone outside never writes: {body}"
    );
    app.share(&member, &shared, "u-g", "reader").await;

    let (status, listed) = app
        .send(Method::GET, "/v1/graphs", &guest, json!(null))
        .await;
    assert_eq!(status, StatusCode::OK, "{listed}");
    let ids: Vec<_> = listed
        .as_array()
        .unwrap()
        .iter()
        .map(|g| g["id"].clone())
        .collect();
    assert_eq!(ids, [json!(shared)]);
    assert_eq!(
        (&listed[0]["access"], &listed[0]["can"]),
        (
            &json!("reader"),
            &json!({ "use": true, "operate": false, "manage": false })
        )
    );
    let (status, _) = app.run(&guest, &shared).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    for path in [
        "/v1/external-locations",
        "/v1/workspace",
        "/v1/ai/connections",
    ] {
        assert_eq!(
            app.answer(Method::GET, path, Some(&guest)).await,
            (StatusCode::FORBIDDEN, Some("rbac/no-membership".to_owned())),
            "{path}"
        );
    }

    let (_, access) = app
        .send(
            Method::GET,
            &format!("/v1/graphs/{shared}/access"),
            &member,
            json!(null),
        )
        .await;
    let gus = access["entries"]
        .as_array()
        .unwrap()
        .iter()
        .find(|e| e["principal"]["id"] == "u-g")
        .expect("the guest is listed");
    assert_eq!(
        (&gus["role"], &gus["because"], &gus["external"]),
        (&json!("reader"), &json!("grant"), &json!(true))
    );
}

/// An owner who allows no outside collaborators refuses new ones; their list
/// names every guest, and removing one takes every grant they held.
#[tokio::test]
async fn an_owner_decides_whether_graphs_leave_the_workspace_and_removes_who_holds_them() {
    let app = spawn_app().await;
    let owner = app.token_for("u-9", OWNER);
    let member = app.token(MEMBER);
    let guest = app.token_in("u-g", "globex", MEMBER);
    app.connection("sink", Direction::Sink, "u-1").await;
    let id = app.submitted(&member).await;
    app.share(&member, &id, "u-g", "reader").await;

    let (status, listed) = app
        .send(Method::GET, "/v1/grants?external=true", &owner, json!(null))
        .await;
    assert_eq!(status, StatusCode::OK, "{listed}");
    assert_eq!(
        (&listed[0]["sub"], &listed[0]["graphs"][0]["id"]),
        (&json!("u-g"), &json!(id))
    );

    let (_, workspace) = app
        .send(Method::GET, "/v1/workspace", &owner, json!(null))
        .await;
    let mut settings = workspace["settings"].clone();
    assert_eq!(
        settings,
        json!({
            "default_graph_access": "reader",
            "members_create_graphs": true,
            "outside_collaborators": true,
            "personal_ai": false,
        })
    );
    settings["outside_collaborators"] = json!(false);
    let (status, _) = app
        .send(
            Method::PUT,
            "/v1/workspace/settings",
            &member,
            settings.clone(),
        )
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN, "settings are an owner's");
    let (status, stored) = app
        .send(Method::PUT, "/v1/workspace/settings", &owner, settings)
        .await;
    assert_eq!(
        (status, &stored["outside_collaborators"]),
        (StatusCode::OK, &json!(false))
    );

    let (status, body) = app
        .send(
            Method::PUT,
            &format!("/v1/graphs/{id}/grants/u-h"),
            &member,
            json!({ "role": "reader", "name": "Hal" }),
        )
        .await;
    assert_eq!(
        (status, body["code"].as_str()),
        (StatusCode::FORBIDDEN, Some("rbac/forbidden"))
    );

    let (status, _) = app
        .send(Method::DELETE, "/v1/grants/u-g", &owner, json!(null))
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert_eq!(
        app.answer(Method::GET, "/v1/graphs", Some(&guest)).await,
        (StatusCode::FORBIDDEN, Some("rbac/no-membership".to_owned())),
        "without a grant a guest is nobody here"
    );
}

/// The default decides what a member holds on a graph nobody shared with
/// them, and an owner who sets it to Writer lets every member run every graph.
#[tokio::test]
async fn the_workspace_default_is_what_a_member_holds_on_an_unshared_graph() {
    let app = spawn_app().await;
    let owner = app.token_for("u-9", OWNER);
    let mine = app.token_for("u-1", MEMBER);
    let theirs = app.token_for("u-2", MEMBER);
    app.connection("sink", Direction::Sink, "u-1").await;
    let id = app.submitted(&mine).await;
    assert_eq!(app.run(&theirs, &id).await.0, StatusCode::FORBIDDEN);

    let (_, workspace) = app
        .send(Method::GET, "/v1/workspace", &owner, json!(null))
        .await;
    let mut settings = workspace["settings"].clone();
    settings["default_graph_access"] = json!("writer");
    let (status, _) = app
        .send(
            Method::PUT,
            "/v1/workspace/settings",
            &owner,
            settings.clone(),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let (status, ran) = app.run(&theirs, &id).await;
    assert_eq!(status, StatusCode::OK, "{ran}");

    settings["default_graph_access"] = json!("none");
    settings["members_create_graphs"] = json!(false);
    app.send(Method::PUT, "/v1/workspace/settings", &owner, settings)
        .await;
    let (_, listed) = app
        .send(Method::GET, "/v1/graphs", &theirs, json!(null))
        .await;
    assert_eq!(listed, json!([]), "none hides an unshared graph");
    let (status, _) = app
        .send(
            Method::POST,
            "/v1/graphs",
            &theirs,
            json!({ "script": "x" }),
        )
        .await;
    assert_eq!(
        status,
        StatusCode::FORBIDDEN,
        "members no longer create graphs"
    );
}
