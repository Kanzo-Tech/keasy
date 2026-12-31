use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use axum::http::{HeaderMap, Method, StatusCode, header};
use axum::response::IntoResponse;
use axum::{Json, Router, routing::get};
use jsonwebtoken::jwk::{Jwk, JwkSet};
use jsonwebtoken::{Algorithm, EncodingKey, Header, encode};
use serde_json::json;

use keasy_server::authentication::permission::Kind;
use keasy_server::configuration::{
    AiHosts, ApplicationSettings, BrandingSettings, DatabaseSettings, OidcSettings, Rate, Settings,
};
use keasy_server::database::{Database, Tx, scratch};
use keasy_server::domain::{
    Actor, AwsRole, ExternalLocationView, Grantee, Identity, PermissionsChange, Privilege,
    Provenance,
};

/// What a test's location is for: a source programs read, or the managed
/// storage graphs land under.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Direction {
    Source,
    Sink,
}
use keasy_server::secrets;
use keasy_server::startup::Application;

/// The server on a free port over a fresh database, verifying tokens against
/// a fake realm; `db` is a second pool on the same database. `address` is the
/// server's root in [`ORG`]: `/v1/graphs` from it is acme's.
pub struct TestApp {
    pub address: String,
    /// The server's root, naming no workspace.
    pub root: String,
    pub client: reqwest::Client,
    pub db: Database,
    pub realm: Realm,
}

/// The key the test instance seals with: the server's, and the second handle's.
/// The organization the tests address, and the application's client.
pub const ORG: &str = "acme";
pub const CLIENT: &str = "keasy";

/// Each organization's id in the fake realm.
pub fn org_id(org: &str) -> uuid::Uuid {
    match org {
        "acme" => "a0000000-0000-4000-8000-000000000001",
        "globex" => "a0000000-0000-4000-8000-000000000002",
        _ => "a0000000-0000-4000-8000-0000000000ff",
    }
    .parse()
    .unwrap()
}

/// The roles a token carries for each role, as Keycloak expands the composites.
pub const MEMBER: &[&str] = &["member"];
pub const OWNER: &[&str] = &["owner", "member"];

/// The server with every default of [`Options`].
pub async fn spawn_app() -> TestApp {
    spawn_app_with(Options::default()).await
}

/// How a test's server differs from the default one; each field defaults on its own.
pub struct Options {
    /// Where its storage service answers: [`DEAD`] unless said.
    pub storage: String,
    /// Each caller's allowance: the build's.
    pub rate: Rate,
    /// Its declared look: none.
    pub branding: BrandingSettings,
    /// Its secrets service does not answer: a stand-in for OpenBao's Transit
    /// unless said (`secrets::fake`).
    pub secrets_down: bool,
}

impl Default for Options {
    fn default() -> Self {
        Self {
            storage: DEAD.into(),
            rate: Rate::BUILT,
            branding: BrandingSettings::default(),
            secrets_down: false,
        }
    }
}

/// The server as `options` describe it.
pub async fn spawn_app_with(options: Options) -> TestApp {
    let Options {
        storage,
        rate,
        branding,
        secrets_down,
    } = options;
    let realm = realm("k1").await;
    let url = scratch::database().await;
    let database = DatabaseSettings {
        url: url.clone().into(),
        max_connections: 4,
    };
    let settings = Settings {
        application: ApplicationSettings {
            bind_addr: "127.0.0.1:0".parse().unwrap(),
            bootstrap_file: None,
            branding,
            storage_url: storage,
            rate,
            ai_hosts: AiHosts::parse("127.0.0.1, api.openai.com, a.example, ollama"),
            secrets: if secrets_down {
                secrets::fake::down().await
            } else {
                secrets::fake::secrets().await
            },
        },
        database,
        oidc: OidcSettings {
            issuer_url: realm.issuer.clone(),
            client_id: CLIENT.into(),
            internal_base_url: None,
        },
    };
    let application = Application::build(settings).await.unwrap();
    let root = format!("http://127.0.0.1:{}", application.port());
    tokio::spawn(application.run_until_stopped(std::future::pending()));

    TestApp {
        address: format!("{root}/{ORG}"),
        root,
        client: reqwest::Client::builder().build().unwrap(),
        db: Database::connect(&url, 2).await.unwrap(),
        realm,
    }
}

impl TestApp {
    /// A token for `u-1` carrying exactly `roles` on this workspace's client.
    /// `u-1`, holding `roles` in this instance's organization.
    pub fn token(&self, roles: &[&str]) -> String {
        self.token_for("u-1", roles)
    }

    pub fn token_for(&self, sub: &str, roles: &[&str]) -> String {
        self.token_in(sub, ORG, roles)
    }

    /// `sub`, holding `roles` here, with the profile claims `profile` (`name`,
    /// `preferred_username`) in place of a good token's.
    pub fn token_profiled(&self, sub: &str, roles: &[&str], profile: serde_json::Value) -> String {
        let mut claims = good(&self.realm);
        claims["sub"] = json!(sub);
        claims["organization"] = json!({ ORG: { "id": org_id(ORG), "resource_access": { CLIENT: { "roles": roles } } } });
        let claims = claims.as_object_mut().unwrap();
        claims.remove("name");
        claims.remove("preferred_username");
        claims.extend(profile.as_object().unwrap().clone());
        mint(&self.realm, json!(claims))
    }

    /// `sub`, holding `roles` in organization `org` only.
    pub fn token_in(&self, sub: &str, org: &str, roles: &[&str]) -> String {
        let mut claims = good(&self.realm);
        claims["sub"] = json!(sub);
        claims["organization"] = json!({ org: { "id": org_id(org), "resource_access": { CLIENT: { "roles": roles } } } });
        mint(&self.realm, claims)
    }

    /// A JSON request; the status and the body.
    pub async fn send(
        &self,
        method: Method,
        path: &str,
        token: &str,
        body: serde_json::Value,
    ) -> (StatusCode, serde_json::Value) {
        let response = self
            .client
            .request(method, format!("{}{path}", self.address))
            .bearer_auth(token)
            .json(&body)
            .send()
            .await
            .unwrap();
        let status = response.status();
        let bytes = response.bytes().await.unwrap();
        (status, serde_json::from_slice(&bytes).unwrap_or_default())
    }

    pub async fn call(&self, method: Method, path: &str, token: Option<&str>) -> StatusCode {
        self.answer(method, path, token).await.0
    }

    /// A request with no body; the status and the `code` of the answer,
    /// when there is one.
    pub async fn answer(
        &self,
        method: Method,
        path: &str,
        token: Option<&str>,
    ) -> (StatusCode, Option<String>) {
        let mut request = self
            .client
            .request(method, format!("{}{path}", self.address));
        if let Some(token) = token {
            request = request.bearer_auth(token);
        }
        let response = request.send().await.unwrap();
        let status = response.status();
        let code = response
            .json::<serde_json::Value>()
            .await
            .ok()
            .and_then(|v| v["code"].as_str().map(str::to_owned));
        (status, code)
    }

    /// A graph to run on the sink `sink`: a draft, submitted with a folder of
    /// its own, idle. Its id.
    pub async fn submitted(&self, token: &str) -> String {
        static FOLDERS: AtomicUsize = AtomicUsize::new(0);
        let folder = format!("out-{}", FOLDERS.fetch_add(1, Ordering::Relaxed));
        let (status, draft) = self
            .send(Method::POST, "/v1/graphs", token, json!({ "script": "x" }))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{draft}");
        let id = draft["id"].as_str().unwrap();
        let (status, graph) = self
            .send(
                Method::POST,
                &format!("/v1/graphs/{id}/submit"),
                token,
                json!({ "folder": folder }),
            )
            .await;
        assert_eq!(status, StatusCode::OK, "{graph}");
        id.to_string()
    }

    /// A graph submitted and run by `token`'s caller, who is its runner. Its id.
    pub async fn running(&self, token: &str) -> String {
        let id = self.submitted(token).await;
        let (status, graph) = self.run(token, &id).await;
        assert_eq!(status, StatusCode::OK, "{graph}");
        id
    }

    /// Share graph `id` with `sub` as `role` (`reader`, `writer`), asked by
    /// `token`'s caller, who must write it.
    pub async fn share(&self, token: &str, id: &str, sub: &str, role: &str) {
        let (status, body) = self
            .send(
                Method::PUT,
                &format!("/v1/graphs/{id}/grants/{sub}"),
                token,
                json!({ "role": role, "name": sub }),
            )
            .await;
        assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    }

    /// `POST /v1/graphs/{id}/run`: the status, and the graph or the refusal.
    pub async fn run(&self, token: &str, id: &str) -> (StatusCode, serde_json::Value) {
        self.send(
            Method::POST,
            &format!("/v1/graphs/{id}/run"),
            token,
            json!(null),
        )
        .await
    }

    /// What the runner reports of graph `id`: `POST /v1/graphs/{id}/status`. The
    /// status, and the graph as the report left it — read back, since a report
    /// answers only whether to stop — or the refusal's body.
    pub async fn report(
        &self,
        token: &str,
        id: &str,
        report: serde_json::Value,
    ) -> (StatusCode, serde_json::Value) {
        let (status, body) = self
            .send(
                Method::POST,
                &format!("/v1/graphs/{id}/status"),
                token,
                report,
            )
            .await;
        if status != StatusCode::OK {
            return (status, body);
        }
        let (_, graph) = self
            .send(Method::GET, &format!("/v1/graphs/{id}"), token, json!(null))
            .await;
        (status, graph)
    }

    /// What fossil's host asks the one vend door: `scope`, for `access`. The
    /// status, and the refusal's code when there is one.
    pub async fn vend(
        &self,
        token: &str,
        scope: serde_json::Value,
        access: &str,
    ) -> (StatusCode, Option<String>) {
        let (status, body) = self
            .send(
                Method::POST,
                "/v1/storage-credentials",
                token,
                json!({ "scope": scope, "access": access }),
            )
            .await;
        (status, body["code"].as_str().map(str::to_owned))
    }

    /// A stored external location `name` at `s3://b/{name}/`, untested, over
    /// the credential `cred` (stored first if missing): a source reads for the
    /// workspace's Members, as a new location does; the managed one is also
    /// made the managed storage.
    pub async fn connection(&self, name: &str, direction: Direction, by: &str) {
        self.store(name, direction, false, by).await;
    }

    /// A stored location whose files the workspace's Members also write.
    pub async fn uploads(&self, name: &str, by: &str) {
        self.store(name, Direction::Source, true, by).await;
    }

    async fn store(&self, name: &str, direction: Direction, uploads: bool, by: &str) {
        let mut tx = self.tx(by).await;
        if keasy_server::credentials::persistence::get(&mut tx, "cred")
            .await
            .unwrap()
            .is_none()
        {
            keasy_server::credentials::persistence::insert(
                &mut tx,
                &scratch::authorized(Kind::Credential),
                "cred",
                &Identity::Aws(AwsRole {
                    role_arn: "arn:aws:iam::1:role/keasy".into(),
                    external_id: "x".into(),
                    region: "us-east-1".into(),
                    sts_endpoint: None,
                    s3_endpoint: None,
                }),
                None,
                &actor(by),
            )
            .await
            .unwrap();
        }
        let view = ExternalLocationView {
            name: name.into(),
            url: format!("s3://b/{name}/"),
            credential: "cred".into(),
            read_only: false,
            managed: false,
            comment: None,
            owner: actor(by).as_owner(),
            provenance: Provenance::created(actor(by)),
            validation: None,
            can: Default::default(),
            granted: Default::default(),
        };
        keasy_server::external_locations::persistence::insert(
            &mut tx,
            &scratch::authorized(Kind::ExternalLocation),
            &view,
            &actor(by),
        )
        .await
        .unwrap();
        if uploads {
            keasy_server::external_locations::grants::change(
                &mut tx,
                scratch::authorized(&view),
                &[PermissionsChange {
                    principal: Grantee::Members,
                    add: vec![Privilege::WriteFiles],
                    remove: vec![],
                }],
                &actor(by),
            )
            .await
            .unwrap();
        }
        if direction == Direction::Sink {
            keasy_server::external_locations::managed::put(
                &mut tx,
                scratch::authorized(keasy_server::workspaces::Settings),
                name,
                "",
            )
            .await
            .unwrap();
        }
        tx.commit().await.unwrap();
    }

    /// Provision [`ORG`], as its first member's request would; its id.
    pub async fn provision(&self) -> uuid::Uuid {
        scratch::provision(&self.db, org_id(ORG), ORG).await;
        org_id(ORG)
    }

    /// A transaction in [`ORG`] for `sub`, the workspace provisioned first.
    pub async fn tx(&self, sub: &str) -> Tx {
        let workspace = self.provision().await;
        scratch::tx(&self.db, workspace, sub).await
    }

    /// Run `sql` in [`ORG`], binding `binds` in order.
    pub async fn execute(&self, sql: &str, binds: &[&str]) {
        let mut tx = self.tx("u-test").await;
        let mut query = sqlx::query(sql);
        for bind in binds {
            query = query.bind(*bind);
        }
        query.execute(&mut *tx).await.unwrap();
        tx.commit().await.unwrap();
    }
}

/// `sub` as a stored row records them, named after their id.
fn actor(sub: &str) -> Actor {
    Actor {
        id: sub.into(),
        name: sub.into(),
    }
}

/// Nothing listens here: a probe through it fails at once.
pub const DEAD: &str = "http://127.0.0.1:1";

/// What the storage service was asked: a location, an access, the token the
/// person called keasy with, and the credential's role.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Asked {
    pub location: String,
    pub access: String,
    pub token: String,
    pub role: String,
}

/// A storage service, as kanzo-ui's answers: the role the credential names
/// reaches `s3://b/`, and a location in it is vended as session credentials
/// for the key `AK` on `s3` — the store's own; anything else is
/// `storage/path`. No token is a 401, as the service's own reader of tokens
/// answers.
pub struct FakeStorage {
    pub url: String,
    pub asked: Arc<Mutex<Vec<Asked>>>,
}

pub async fn fake_storage(s3: &str) -> FakeStorage {
    let asked = Arc::new(Mutex::new(Vec::new()));
    let (seen, s3) = (asked.clone(), s3.to_string());
    let answer = move |headers: HeaderMap, Json(body): Json<serde_json::Value>| {
        let (seen, s3) = (seen.clone(), s3.clone());
        async move {
            let Some(token) = headers
                .get("x-forwarded-access-token")
                .and_then(|v| v.to_str().ok())
            else {
                return (
                    StatusCode::UNAUTHORIZED,
                    Json(json!({ "code": "session/absent" })),
                )
                    .into_response();
            };
            let location = body["location"].as_str().unwrap_or_default().to_string();
            seen.lock().unwrap().push(Asked {
                location: location.clone(),
                access: body["access"].as_str().unwrap_or_default().to_string(),
                token: token.to_string(),
                role: body["credential"]["aws"]["roleArn"]
                    .as_str()
                    .unwrap_or_default()
                    .to_string(),
            });
            if !location.starts_with("s3://b/") || location == "s3://b/" {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "code": "storage/path", "detail": format!("{location} is in no storage location of this deployment") })),
                )
                    .into_response();
            }
            Json(json!({ "storage-credentials": [{ "prefix": location, "config": {
                "s3.access-key-id": "AK", "s3.secret-access-key": "SK", "s3.session-token": "T",
                "s3.session-token-expires-at-ms": "0", "client.region": "us-east-1", "s3.endpoint": s3,
            } }] }))
            .into_response()
        }
    };
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(
            listener,
            Router::new().route("/v1/credentials", axum::routing::post(answer)),
        )
        .await
        .unwrap();
    });
    FakeStorage {
        url: format!("http://{addr}"),
        asked,
    }
}

/// A store that answers as S3 does, enough for LIST and PUT: every bucket is
/// empty and every write lands — for the access key `AK`. Any other key is
/// refused, as S3 refuses a key it does not know.
pub async fn fake_s3() -> String {
    async fn answer(method: Method, headers: HeaderMap) -> axum::response::Response {
        let signed_by_ak = headers
            .get(header::AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
            .is_some_and(|v| v.contains("Credential=AK/"));
        if !signed_by_ak {
            return StatusCode::FORBIDDEN.into_response();
        }
        match method {
            Method::GET => (
                [(header::CONTENT_TYPE, "application/xml")],
                r#"<?xml version="1.0" encoding="UTF-8"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>b</Name><KeyCount>0</KeyCount><MaxKeys>1000</MaxKeys><IsTruncated>false</IsTruncated></ListBucketResult>"#,
            )
                .into_response(),
            Method::PUT => {
                let mut headers = HeaderMap::new();
                headers.insert(header::ETAG, "\"e\"".parse().unwrap());
                (StatusCode::OK, headers).into_response()
            }
            Method::DELETE => StatusCode::NO_CONTENT.into_response(),
            _ => StatusCode::METHOD_NOT_ALLOWED.into_response(),
        }
    }
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, Router::new().fallback(answer))
            .await
            .unwrap();
    });
    format!("http://{addr}")
}

// A fake Keycloak: a P-256 key, a discovery document and a JWKS served over a
// real socket. A test mints a genuinely signed token and asks the server what
// it makes of it — the only way to test a signature check, an `aud` check and
// a key rotation at all.

pub struct Realm {
    pub issuer: String,
    key: EncodingKey,
    kid: String,
    /// Every request this realm has served. What the cooldown is asserted on:
    /// a floor is only a floor if it shows up as requests not made.
    hits: Arc<AtomicUsize>,
}

impl Realm {
    pub fn requests(&self) -> usize {
        self.hits.load(Ordering::SeqCst)
    }
}

/// Serve a discovery document and a JWKS holding `kid`, and answer with the
/// issuer they were published at.
pub async fn realm(kid: &str) -> Realm {
    let pair = rcgen::KeyPair::generate().unwrap();
    let key = EncodingKey::from_ec_pem(pair.serialize_pem().as_bytes()).unwrap();
    let mut jwk = Jwk::from_encoding_key(&key, Algorithm::ES256).unwrap();
    jwk.common.key_id = Some(kid.to_string());

    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let issuer = format!("http://{}/realms/keasy", listener.local_addr().unwrap());

    let jwks = serde_json::to_value(JwkSet { keys: vec![jwk] }).unwrap();
    let discovery = json!({ "issuer": issuer, "jwks_uri": format!("{issuer}/certs") });

    let hits = Arc::new(AtomicUsize::new(0));
    let (on_discovery, on_certs) = (hits.clone(), hits.clone());
    let app = Router::new()
        .route(
            "/realms/keasy/.well-known/openid-configuration",
            get(move || {
                on_discovery.fetch_add(1, Ordering::SeqCst);
                async move { Json(discovery) }
            }),
        )
        .route(
            "/realms/keasy/certs",
            get(move || {
                on_certs.fetch_add(1, Ordering::SeqCst);
                async move { Json(jwks) }
            }),
        );
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });

    Realm {
        issuer,
        key,
        kid: kid.to_string(),
        hits,
    }
}

pub fn mint(realm: &Realm, claims: serde_json::Value) -> String {
    let mut header = Header::new(Algorithm::ES256);
    header.kid = Some(realm.kid.clone());
    encode(&header, &claims, &realm.key).unwrap()
}

fn in_an_hour() -> i64 {
    jiff::Timestamp::now().as_second() + 3600
}

/// Everything a good token carries, before a test spoils one field of it.
pub fn good(realm: &Realm) -> serde_json::Value {
    json!({
        "sub": "u-1",
        "iss": realm.issuer,
        "aud": ["keasy-api", "account"],
        "azp": CLIENT,
        "exp": in_an_hour(),
        "email": "dev@keasy.local",
        "name": "Dev User",
        "preferred_username": "dev",
        "organization": {
            ORG: { "id": org_id(ORG), "resource_access": { CLIENT: { "roles": OWNER } } },
            "globex": { "id": org_id("globex"), "resource_access": { CLIENT: { "roles": MEMBER } } },
        },
    })
}
