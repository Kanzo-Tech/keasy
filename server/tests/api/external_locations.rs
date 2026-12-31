use axum::http::{Method, StatusCode};
use serde_json::json;

use crate::helpers::Direction;
use crate::helpers::{
    Asked, MEMBER, OWNER, Options, fake_s3, fake_storage, spawn_app, spawn_app_with,
};

/// The managed storage, and a location a graph wrote under, cannot be
/// deleted; the refusal names what is in the way.
#[tokio::test]
async fn what_is_in_use_is_not_deleted() {
    let app = spawn_app().await;
    let member = app.token(MEMBER);
    let owner = app.token_for("u-owner", OWNER);
    app.connection("data", Direction::Source, "u-1").await;
    app.connection("sink", Direction::Sink, "u-1").await;

    let (status, graph) = app
        .send(
            Method::POST,
            "/v1/graphs",
            &member,
            json!({ "script": "x" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{graph}");
    assert_eq!(graph["location"], "sink");
    let (status, _) = app
        .send(
            Method::DELETE,
            "/v1/external-locations/sink",
            &owner,
            json!(null),
        )
        .await;
    assert_eq!(status, StatusCode::CONFLICT, "the managed storage stays");
    app.send(
        Method::PUT,
        "/v1/managed-storage",
        &owner,
        json!({ "external_location": "data" }),
    )
    .await;
    let (status, body) = app
        .send(
            Method::DELETE,
            "/v1/external-locations/sink",
            &owner,
            json!(null),
        )
        .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["data"]["dependents"], json!([graph["id"]]));

    let (status, _) = app
        .send(Method::DELETE, "/v1/credentials/cred", &owner, json!(null))
        .await;
    assert_eq!(
        status,
        StatusCode::CONFLICT,
        "a credential locations use stays"
    );
}

/// External locations never overlap — Unity Catalog's rule. A location cannot
/// hold another, sit inside one, or share a prefix with one, however its URL
/// is spelt; the refusal names who it collides with, and comes before any test.
#[tokio::test]
async fn an_external_location_never_overlaps_another() {
    let app = spawn_app().await;
    let owner = app.token(OWNER);
    app.connection("data", Direction::Source, "u-1").await;
    app.connection("sink", Direction::Sink, "u-1").await;

    for (url, collides) in [
        ("s3://b/", vec!["data", "sink"]),
        ("s3a://b/sink/", vec!["sink"]),
        ("s3://b/sink/graph-1/", vec!["sink"]),
        ("s3://b/data/nested", vec!["data"]),
    ] {
        let (status, body) = app
            .send(
                Method::POST,
                "/v1/external-locations",
                &owner,
                json!({ "name": "other", "url": url, "credential": "cred" }),
            )
            .await;
        assert_eq!(status, StatusCode::CONFLICT, "{url}: {body}");
        assert_eq!(body["code"], "location/overlaps", "{url}");
        assert_eq!(body["data"]["dependents"], json!(collides), "{url}");
    }

    let (status, body) = app
        .send(
            Method::POST,
            "/v1/external-locations",
            &owner,
            json!({ "name": "other", "url": "s3://b/data-private/", "credential": "cred" }),
        )
        .await;
    assert_ne!(
        status,
        StatusCode::CONFLICT,
        "a sibling prefix is not an overlap: {body}"
    );
}

/// An external location reaches what its credential reaches: only an Owner
/// creates one, and a Member reads and writes files under it as its grants
/// say — READ FILES for every Member from the start, WRITE FILES once granted.
#[tokio::test]
async fn a_member_reads_and_writes_files_as_granted() {
    let app = spawn_app_with(Options {
        storage: fake_storage(&fake_s3().await).await.url,
        ..Options::default()
    })
    .await;
    let member = app.token_for("u-m", MEMBER);
    let owner = app.token_for("u-o", OWNER);
    app.connection("data", Direction::Source, "u-o").await;

    let (status, _) = app
        .send(
            Method::POST,
            "/v1/external-locations",
            &member,
            json!({ "name": "mine", "url": "s3://b/mine/", "credential": "cred" }),
        )
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN, "an Owner's");

    let (status, body) = app
        .send(
            Method::GET,
            "/v1/external-locations/data",
            &member,
            json!(null),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        body["can"],
        json!({ "read_files": true, "write_files": false, "manage": false })
    );
    assert_eq!(
        app.vend(&member, json!({ "connection": "data" }), "read")
            .await
            .0,
        StatusCode::OK
    );
    assert_eq!(
        app.vend(&member, json!({ "connection": "data" }), "write")
            .await
            .0,
        StatusCode::FORBIDDEN
    );

    let (status, body) = app
        .send(
            Method::PATCH,
            "/v1/external-locations/data/permissions",
            &owner,
            json!({ "changes": [
                { "principal": { "kind": "person", "id": "u-m" }, "add": ["write_files"] },
                { "principal": { "kind": "members" }, "remove": ["read_files"] },
            ] }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(
        body["privilege_assignments"],
        json!([{ "principal": { "kind": "person", "id": "u-m", "display_name": "Dev User" }, "privileges": ["write_files"] }])
    );
    assert_eq!(
        app.vend(&member, json!({ "connection": "data" }), "write")
            .await
            .0,
        StatusCode::OK
    );
    assert_eq!(
        app.vend(&member, json!({ "connection": "data" }), "read")
            .await
            .0,
        StatusCode::FORBIDDEN,
        "READ FILES revoked from the Members"
    );

    // Read-only: nobody writes, an Owner included, and nobody is granted WRITE FILES.
    let (status, _) = app
        .send(
            Method::PATCH,
            "/v1/external-locations/data",
            &owner,
            json!({ "read_only": true }),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        app.vend(&owner, json!({ "connection": "data" }), "write")
            .await
            .0,
        StatusCode::FORBIDDEN
    );
    let (status, _) = app
        .send(
            Method::PATCH,
            "/v1/external-locations/data/permissions",
            &owner,
            json!({ "changes": [{ "principal": { "kind": "members" }, "add": ["write_files"] }] }),
        )
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

/// A store holding three objects under every prefix.
async fn three_objects() -> String {
    use axum::http::header;
    use axum::response::IntoResponse;
    async fn answer(uri: axum::http::Uri) -> axum::response::Response {
        let prefix = uri
            .query()
            .and_then(|q| q.split('&').find_map(|kv| kv.strip_prefix("prefix=")))
            .unwrap_or_default()
            .replace("%2F", "/");
        let contents: String = (0..3)
            .map(|i| {
                format!(
                    "<Contents><Key>{prefix}f{i}.csv</Key><LastModified>2026-01-01T00:00:00.000Z</LastModified><ETag>\"e\"</ETag><Size>1</Size></Contents>"
                )
            })
            .collect();
        (
            [(header::CONTENT_TYPE, "application/xml")],
            format!(
                r#"<?xml version="1.0" encoding="UTF-8"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>b</Name><KeyCount>3</KeyCount><MaxKeys>1000</MaxKeys><IsTruncated>false</IsTruncated>{contents}</ListBucketResult>"#
            ),
        )
            .into_response()
    }
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, axum::Router::new().fallback(answer))
            .await
            .unwrap();
    });
    format!("http://{addr}")
}

/// A listing is a page: under the prefix it is asked for, which never leaves
/// the location's own, and at most `limit` long, saying whether there was more.
#[tokio::test]
async fn a_listing_stays_under_its_prefix_and_says_when_it_was_cut() {
    let app = spawn_app_with(Options {
        storage: fake_storage(&three_objects().await).await.url,
        ..Options::default()
    })
    .await;
    let member = app.token(MEMBER);
    app.connection("data", Direction::Source, "u-1").await;

    let (app, member) = (&app, &member);
    let list = |query: &'static str| async move {
        let (status, body) = app
            .send(
                Method::GET,
                &format!("/v1/external-locations/data/files{query}"),
                member,
                json!(null),
            )
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let paths: Vec<String> = body["files"]
            .as_array()
            .unwrap()
            .iter()
            .map(|f| f["path"].as_str().unwrap().to_owned())
            .collect();
        (paths, body["truncated"].clone())
    };
    assert_eq!(
        list("?prefix=dynamic/").await,
        (
            vec![
                "data/dynamic/f0.csv".to_owned(),
                "data/dynamic/f1.csv".to_owned(),
                "data/dynamic/f2.csv".to_owned()
            ],
            json!(false)
        )
    );
    let (paths, truncated) = list("?limit=2").await;
    assert_eq!((paths.len(), truncated), (2, json!(true)));
    for prefix in ["..", "a/../b", "a//b"] {
        let (status, body) = app
            .send(
                Method::GET,
                &format!("/v1/external-locations/data/files?prefix={prefix}"),
                member,
                json!(null),
            )
            .await;
        assert_eq!(
            (status, body["data"]["field"].as_str()),
            (StatusCode::BAD_REQUEST, Some("prefix")),
            "{prefix}"
        );
    }
}

/// A location is a URL and a credential's name, and nothing that opens it:
/// the storage service is asked, with the caller's own token and the
/// credential's role, for exactly the location — to read and to write it when
/// it is tested, to read it when it is listed — and keasy stores no key.
#[tokio::test]
async fn a_location_is_tested_and_listed_with_what_the_storage_service_vends_the_caller() {
    let storage = fake_storage(&fake_s3().await).await;
    let app = spawn_app_with(Options {
        storage: storage.url.clone(),
        ..Options::default()
    })
    .await;
    let owner = app.token_for("u-9", OWNER);
    let (status, credential) = app
        .send(
            Method::POST,
            "/v1/credentials",
            &owner,
            json!({ "name": "aws", "aws": { "role_arn": "arn:aws:iam::1:role/keasy" } }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{credential}");
    assert_eq!(credential["cloud"], "aws");
    assert_eq!(credential["aws"]["external_id"].as_str().unwrap().len(), 32);

    let (status, body) = app
        .send(
            Method::POST,
            "/v1/external-locations",
            &owner,
            json!({ "name": "data", "url": "s3a://b/data", "credential": "aws" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    assert_eq!(body["url"], "s3://b/data/", "stored canonical");
    assert_eq!(body["validation"]["results"][0]["operation"], "list");
    assert_eq!(body["validation"]["results"][1]["operation"], "write");
    let (status, body) = app
        .send(
            Method::GET,
            "/v1/external-locations/data/files",
            &owner,
            json!(null),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let (_, body) = app
        .send(Method::GET, "/v1/credentials/aws", &owner, json!(null))
        .await;
    assert_eq!(body["used_by"], 1);

    let asked = |access: &str| Asked {
        location: "s3://b/data/".into(),
        access: access.into(),
        token: owner.clone(),
        role: "arn:aws:iam::1:role/keasy".into(),
    };
    assert_eq!(
        *storage.asked.lock().unwrap(),
        vec![asked("read"), asked("write"), asked("read")]
    );
}

/// A URL its credential cannot open is refused as that, on its field, and is
/// not stored: in another cloud than the credential's, or a store keasy cannot
/// name in full — an Azure container without its account.
#[tokio::test]
async fn a_location_its_credential_cannot_open_is_refused() {
    let app = spawn_app_with(Options {
        storage: fake_storage(&fake_s3().await).await.url,
        ..Options::default()
    })
    .await;
    let owner = app.token(OWNER);
    app.connection("seed", Direction::Source, "u-1").await;
    for (url, code) in [
        ("s3://elsewhere/data/", "store/undeclared"),
        ("gs://b/data/", "store/undeclared"),
        ("az://container/data/", "request/invalid"),
        ("https://example.org/data/", "request/invalid"),
    ] {
        let (status, body) = app
            .send(
                Method::POST,
                "/v1/external-locations",
                &owner,
                json!({ "name": "data", "url": url, "credential": "cred" }),
            )
            .await;
        assert_eq!(
            (
                status,
                body["code"].as_str(),
                body["data"]["field"].as_str()
            ),
            (StatusCode::BAD_REQUEST, Some(code), Some("url")),
            "{url}: {body}"
        );
    }
    let (status, _) = app
        .send(
            Method::GET,
            "/v1/external-locations/data",
            &owner,
            json!(null),
        )
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

/// Testing a location before creating it is the create, rolled back: the same
/// checks and test, the same refusals, and nothing stored.
#[tokio::test]
async fn a_location_is_tested_before_it_is_created_and_nothing_is_stored() {
    let app = spawn_app_with(Options {
        storage: fake_storage(&fake_s3().await).await.url,
        ..Options::default()
    })
    .await;
    let owner = app.token(OWNER);
    app.connection("taken", Direction::Source, "u-1").await;
    let test = |body: serde_json::Value| {
        let (app, owner) = (&app, &owner);
        async move {
            app.send(
                Method::POST,
                "/v1/external-locations?dry_run=true",
                owner,
                body,
            )
            .await
        }
    };

    let (status, body) =
        test(json!({ "name": "data", "url": "s3a://b/data", "credential": "cred" })).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["url"], "s3://b/data/");
    assert_eq!(body["validation"]["results"][0]["result"], "pass");
    let (status, _) = app
        .send(
            Method::GET,
            "/v1/external-locations/data",
            &owner,
            json!(null),
        )
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "a test stores nothing");

    let (status, body) =
        test(json!({ "name": "data", "url": "s3://elsewhere/data/", "credential": "cred" })).await;
    assert_eq!(
        (status, body["code"].as_str()),
        (StatusCode::BAD_REQUEST, Some("store/undeclared")),
        "{body}"
    );
    let (status, body) =
        test(json!({ "name": "taken", "url": "s3://b/other/", "credential": "cred" })).await;
    assert_eq!(
        (status, body["code"].as_str()),
        (StatusCode::CONFLICT, Some("resource/already-exists")),
        "{body}"
    );
}

/// Credentials and the managed storage are an Owner's: a Member reads where
/// graphs land and nothing more.
#[tokio::test]
async fn credentials_and_the_managed_storage_are_an_owners() {
    let app = spawn_app().await;
    let member = app.token_for("u-m", MEMBER);
    let owner = app.token_for("u-o", OWNER);
    app.connection("sink", Direction::Sink, "u-o").await;
    app.connection("ro", Direction::Source, "u-o").await;
    app.execute(
        "UPDATE external_locations SET read_only = true WHERE name = 'ro'",
        &[],
    )
    .await;

    assert_eq!(
        app.call(Method::GET, "/v1/credentials", Some(&member))
            .await,
        StatusCode::FORBIDDEN
    );
    // keasy generates an AWS role's external ID, and keeps it across an edit:
    // one a request names is never what is stored.
    let (status, made) = app
        .send(
            Method::POST,
            "/v1/credentials",
            &owner,
            json!({ "name": "role", "aws": { "role_arn": "arn:aws:iam::1:role/r", "external_id": "mine" } }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{made}");
    let generated = made["aws"]["external_id"].as_str().unwrap().to_owned();
    assert_ne!(generated, "mine");
    let (status, edited) = app
        .send(
            Method::PATCH,
            "/v1/credentials/role",
            &owner,
            json!({ "aws": { "role_arn": "arn:aws:iam::1:role/s", "external_id": "mine" } }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{edited}");
    assert_eq!(edited["aws"]["external_id"], generated);
    let (status, body) = app
        .send(Method::GET, "/v1/managed-storage", &member, json!(null))
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        body,
        json!({ "external_location": "sink", "path": "", "url": "s3://b/sink/" })
    );
    let put = |token: &str, body: serde_json::Value| {
        let app = &app;
        let token = token.to_string();
        async move {
            app.send(Method::PUT, "/v1/managed-storage", &token, body)
                .await
        }
    };
    assert_eq!(
        put(&member, json!({ "external_location": "sink" })).await.0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        put(&owner, json!({ "external_location": "ro" })).await.0,
        StatusCode::BAD_REQUEST,
        "graphs are written there"
    );
    let (status, body) = put(
        &owner,
        json!({ "external_location": "sink", "path": "/graphs/v2/" }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["url"], "s3://b/sink/graphs/v2/");
    assert_eq!(
        put(
            &owner,
            json!({ "external_location": "sink", "path": "a/../b" })
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
}
