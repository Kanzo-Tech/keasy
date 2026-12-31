//! The platform's secrets service: OpenBao's Transit engine, which holds the
//! keys and never the secrets (kanzo-ui `services/secrets`, its README is the
//! contract). keasy sends it a secret and keeps the ciphertext it answers in
//! its own row, under the database's isolation; to use the secret it sends the
//! ciphertext back. A workspace's secrets are sealed under `ws-<organization
//! id>`, so a ciphertext copied into another workspace's row opens nowhere, and
//! deleting that key makes every secret of the workspace unreadable at once.
//!
//! The server logs in with its workload token — the file
//! `KEASY_SECRETS_TOKEN_FILE` names, read again at each login because whatever issues it rotates it under
//! us (the kubelet, or development's issuer) — and holds the OpenBao token it
//! gets until shortly before it lapses. A token OpenBao no longer honours is
//! dropped and the call made once more after a fresh login.
//!
//! **Unavailable is a notice, not an outage.** Only what needs a secret fails
//! when OpenBao does not answer — `secrets/unavailable`, 503 — and everything
//! else keeps serving: a connection without a key still runs, and the list of
//! connections never opens a key (it says only whether there is one).
//!
//! It replaces `KEASY_SECRET_KEY`, a key the server held itself and sealed
//! with: one leaked file opened every workspace's secrets, nothing rotated it,
//! and nothing said who opened what. *What would reverse it:* a deployment that
//! cannot run OpenBao — then a cloud KMS behind the same three calls, not a key
//! in the server again.

use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

use base64::Engine;
use secrecy::{ExposeSecret, SecretString};
use serde::Deserialize;
use serde_json::json;
use tokio::sync::Mutex;
use uuid::Uuid;

use crate::error::{Refusal, ServerCode};

/// How long a call to OpenBao may take before it is said not to answer.
const DEADLINE: Duration = Duration::from_secs(5);
/// How long before its lease ends an OpenBao token is replaced.
const MARGIN: Duration = Duration::from_secs(60);

/// The Transit key a secret is sealed under.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KeyName(String);

impl KeyName {
    /// The workspace's: `ws-<organization id>`.
    pub fn workspace(id: Uuid) -> Self {
        Self(format!("ws-{id}"))
    }

    /// A person's: `user-<sub>`. Keycloak's `sub` is a UUID; any other is
    /// written in hex, so the name stays one path segment Transit accepts.
    pub fn person(sub: &str) -> Self {
        if !sub.is_empty() && sub.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
            Self(format!("user-{sub}"))
        } else {
            Self(format!(
                "user-x{}",
                sub.bytes().map(|b| format!("{b:02x}")).collect::<String>()
            ))
        }
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// Why a secret could not be sealed or opened.
#[derive(Debug, thiserror::Error)]
pub enum SecretsError {
    /// OpenBao did not answer, answered 5xx, or this deployment names none.
    #[error("the secrets service is unavailable: {0}")]
    Unavailable(String),
    /// OpenBao answered and refused: a login it does not accept, a ciphertext
    /// that is not this key's. A fault of keasy's or of the deployment's.
    #[error("the secrets service refused: {0}")]
    Refused(String),
}

impl From<SecretsError> for Refusal {
    fn from(e: SecretsError) -> Self {
        match e {
            SecretsError::Unavailable(why) => {
                tracing::warn!(error = %why, "secrets service unavailable");
                Refusal::new(
                    ServerCode::SecretsUnavailable,
                    "The secrets service is not answering: what needs a key waits until it does",
                )
            }
            SecretsError::Refused(why) => {
                tracing::error!(error = %why, "secrets service refused");
                Refusal::internal()
            }
        }
    }
}

/// The secrets service, as configured: `KEASY_SECRETS_URL` (`http://secrets:8200`
/// on the platform's `kanzo-secrets` network) and `KEASY_SECRETS_TOKEN_FILE`.
#[derive(Clone)]
pub struct Secrets(Option<Arc<Transit>>);

struct Transit {
    addr: url::Url,
    token_file: PathBuf,
    http: reqwest::Client,
    token: Mutex<Option<(SecretString, Instant)>>,
}

#[derive(Deserialize)]
struct Login {
    auth: LoginAuth,
}

#[derive(Deserialize)]
struct LoginAuth {
    client_token: String,
    lease_duration: u64,
}

#[derive(Deserialize)]
struct Answer<T> {
    data: T,
}

#[derive(Deserialize)]
struct Sealed {
    ciphertext: String,
}

#[derive(Deserialize)]
struct Opened {
    plaintext: String,
}

impl Secrets {
    /// The service at `addr`, logging in with the workload token in `token_file`.
    pub fn openbao(addr: url::Url, token_file: PathBuf) -> Self {
        let http = reqwest::Client::builder()
            .timeout(DEADLINE)
            .build()
            .expect("an HTTP client");
        Self(Some(Arc::new(Transit {
            addr,
            token_file,
            http,
            token: Mutex::new(None),
        })))
    }

    /// No secrets service: a deployment that sets no `KEASY_SECRETS_URL`. Keyless
    /// connections (a local Ollama) run; storing or using a key is
    /// `secrets/unavailable`.
    pub fn none() -> Self {
        Self(None)
    }

    fn transit(&self) -> Result<&Transit, SecretsError> {
        self.0.as_deref().ok_or_else(|| {
            SecretsError::Unavailable(
                "this deployment names no secrets service (KEASY_SECRETS_URL)".into(),
            )
        })
    }

    /// `secret` sealed under `key`: the ciphertext a row keeps (`vault:v1:…`).
    pub async fn seal(&self, key: &KeyName, secret: &SecretString) -> Result<String, SecretsError> {
        let plaintext = base64::engine::general_purpose::STANDARD.encode(secret.expose_secret());
        let answer: Sealed = self
            .transit()?
            .call(
                &format!("v1/transit/encrypt/{}", key.as_str()),
                json!({ "plaintext": plaintext }),
            )
            .await?;
        Ok(answer.ciphertext)
    }

    /// `ciphertext`, sealed under `key`, opened.
    pub async fn open(
        &self,
        key: &KeyName,
        ciphertext: &str,
    ) -> Result<SecretString, SecretsError> {
        let answer: Opened = self
            .transit()?
            .call(
                &format!("v1/transit/decrypt/{}", key.as_str()),
                json!({ "ciphertext": ciphertext }),
            )
            .await?;
        let bytes = secrecy::zeroize::Zeroizing::new(
            base64::engine::general_purpose::STANDARD
                .decode(answer.plaintext)
                .map_err(|e| SecretsError::Refused(format!("plaintext not base64: {e}")))?,
        );
        let text = std::str::from_utf8(&bytes)
            .map_err(|_| SecretsError::Refused("the opened secret is not text".into()))?;
        Ok(SecretString::from(text))
    }
}

/// A failure to reach OpenBao, or its 5xx, as unavailable.
fn unreachable(e: reqwest::Error) -> SecretsError {
    SecretsError::Unavailable(e.to_string())
}

impl Transit {
    fn url(&self, path: &str) -> url::Url {
        self.addr
            .join(path)
            .expect("a path under the secrets service")
    }

    /// The OpenBao token, logged in again when there is none or it is about to lapse.
    async fn token(&self) -> Result<SecretString, SecretsError> {
        let mut held = self.token.lock().await;
        if let Some((token, until)) = held.as_ref()
            && Instant::now() < *until
        {
            return Ok(token.clone());
        }
        // Read at each login: the file is rotated under the running server.
        let jwt = tokio::fs::read_to_string(&self.token_file)
            .await
            .map_err(|e| {
                SecretsError::Unavailable(format!(
                    "read the workload token {}: {e}",
                    self.token_file.display()
                ))
            })?;
        let response = self
            .http
            .post(self.url("v1/auth/workload/login"))
            .json(&json!({ "role": "server", "jwt": jwt.trim() }))
            .send()
            .await
            .map_err(unreachable)?;
        let status = response.status();
        if status.is_server_error() {
            return Err(SecretsError::Unavailable(format!(
                "login answered {status}"
            )));
        }
        if !status.is_success() {
            return Err(SecretsError::Refused(format!("login answered {status}")));
        }
        let login: Login = response.json().await.map_err(unreachable)?;
        let token = SecretString::from(login.auth.client_token);
        let lease = Duration::from_secs(login.auth.lease_duration);
        *held = Some((token.clone(), Instant::now() + lease.saturating_sub(MARGIN)));
        Ok(token)
    }

    /// POST `body` to `path` with the token, once more after a fresh login if
    /// OpenBao no longer honours it.
    async fn call<T: serde::de::DeserializeOwned>(
        &self,
        path: &str,
        body: serde_json::Value,
    ) -> Result<T, SecretsError> {
        for attempt in 0..2 {
            let token = self.token().await?;
            let response = self
                .http
                .post(self.url(path))
                .header("X-Vault-Token", token.expose_secret())
                .json(&body)
                .send()
                .await
                .map_err(unreachable)?;
            let status = response.status();
            if status == reqwest::StatusCode::FORBIDDEN && attempt == 0 {
                *self.token.lock().await = None;
                continue;
            }
            if status.is_server_error() {
                return Err(SecretsError::Unavailable(format!(
                    "{path} answered {status}"
                )));
            }
            if !status.is_success() {
                return Err(SecretsError::Refused(format!("{path} answered {status}")));
            }
            let answer: Answer<T> = response.json().await.map_err(unreachable)?;
            return Ok(answer.data);
        }
        Err(SecretsError::Refused(format!(
            "{path}: the token was refused twice"
        )))
    }
}

/// A stand-in for OpenBao's Transit, for tests: the same three calls, a login
/// that accepts the token file's content alone, and a ciphertext that opens only
/// under the key that sealed it. It holds no real key: the "ciphertext" is the
/// key's name and the plaintext, and a test reads nothing into its secrecy.
#[cfg(any(test, feature = "testing"))]
pub mod fake {
    use super::*;
    use axum::extract::Path;
    use axum::http::{HeaderMap, StatusCode};
    use axum::routing::post;
    use axum::{Json, Router};

    const JWT: &str = "workload-token";
    const TOKEN: &str = "openbao-token";

    fn authorized(headers: &HeaderMap) -> bool {
        headers.get("X-Vault-Token").and_then(|v| v.to_str().ok()) == Some(TOKEN)
    }

    async fn login(Json(body): Json<serde_json::Value>) -> (StatusCode, Json<serde_json::Value>) {
        if body["role"] == "server" && body["jwt"] == JWT {
            let auth = json!({ "auth": { "client_token": TOKEN, "lease_duration": 3600 } });
            (StatusCode::OK, Json(auth))
        } else {
            (
                StatusCode::BAD_REQUEST,
                Json(json!({ "errors": ["denied"] })),
            )
        }
    }

    async fn encrypt(
        Path(key): Path<String>,
        headers: HeaderMap,
        Json(body): Json<serde_json::Value>,
    ) -> (StatusCode, Json<serde_json::Value>) {
        if !authorized(&headers) {
            return (
                StatusCode::FORBIDDEN,
                Json(json!({ "errors": ["permission denied"] })),
            );
        }
        let plaintext = body["plaintext"].as_str().unwrap_or_default();
        let ciphertext = format!("vault:v1:{key}:{plaintext}");
        (
            StatusCode::OK,
            Json(json!({ "data": { "ciphertext": ciphertext } })),
        )
    }

    async fn decrypt(
        Path(key): Path<String>,
        headers: HeaderMap,
        Json(body): Json<serde_json::Value>,
    ) -> (StatusCode, Json<serde_json::Value>) {
        if !authorized(&headers) {
            return (
                StatusCode::FORBIDDEN,
                Json(json!({ "errors": ["permission denied"] })),
            );
        }
        let ciphertext = body["ciphertext"].as_str().unwrap_or_default();
        match ciphertext
            .strip_prefix("vault:v1:")
            .and_then(|rest| rest.strip_prefix(&format!("{key}:")))
        {
            Some(plaintext) => (
                StatusCode::OK,
                Json(json!({ "data": { "plaintext": plaintext } })),
            ),
            None => (
                StatusCode::BAD_REQUEST,
                Json(json!({ "errors": ["cipher: message authentication failed"] })),
            ),
        }
    }

    /// A Transit on a free port, and the token file a server logs in with:
    /// `(KEASY_SECRETS_URL, KEASY_SECRETS_TOKEN_FILE)`.
    pub async fn transit() -> (url::Url, PathBuf) {
        let app = Router::new()
            .route("/v1/auth/workload/login", post(login))
            .route("/v1/transit/encrypt/{key}", post(encrypt))
            .route("/v1/transit/decrypt/{key}", post(decrypt));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let file = std::env::temp_dir().join(format!("keasy-workload-{}.jwt", Uuid::new_v4()));
        std::fs::write(&file, JWT).unwrap();
        (format!("http://{addr}/").parse().unwrap(), file)
    }

    /// [`Secrets`] over a fresh [`transit`].
    pub async fn secrets() -> Secrets {
        let (addr, file) = transit().await;
        Secrets::openbao(addr, file)
    }

    /// [`Secrets`] whose OpenBao does not answer: a port nothing listens on.
    pub async fn down() -> Secrets {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        drop(listener);
        let (_, file) = transit().await;
        Secrets::openbao(format!("http://{addr}/").parse().unwrap(), file)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn acme() -> KeyName {
        KeyName::workspace(Uuid::from_u128(1))
    }

    #[tokio::test]
    async fn a_secret_sealed_under_a_workspace_opens_there_and_nowhere_else() {
        let secrets = fake::secrets().await;
        let sealed = secrets
            .seal(&acme(), &SecretString::from("sk-1"))
            .await
            .unwrap();
        assert!(sealed.starts_with("vault:v1:"));
        assert!(!sealed.contains("sk-1"), "the row keeps no plaintext");
        let opened = secrets.open(&acme(), &sealed).await.unwrap();
        assert_eq!(opened.expose_secret(), "sk-1");

        let globex = KeyName::workspace(Uuid::from_u128(2));
        assert!(matches!(
            secrets.open(&globex, &sealed).await,
            Err(SecretsError::Refused(_))
        ));
    }

    #[tokio::test]
    async fn without_openbao_what_needs_a_key_is_unavailable() {
        for secrets in [Secrets::none(), fake::down().await] {
            assert!(matches!(
                secrets.seal(&acme(), &SecretString::from("sk")).await,
                Err(SecretsError::Unavailable(_))
            ));
        }
        let refusal = Refusal::from(SecretsError::Unavailable("down".into()));
        assert_eq!(refusal.status.as_u16(), 503);
    }

    /// The token file is read at each login: the one written after the first
    /// login is the one the next login presents.
    #[tokio::test]
    async fn a_token_openbao_stops_honouring_is_replaced_by_a_fresh_login() {
        let (addr, file) = fake::transit().await;
        let secrets = Secrets::openbao(addr, file.clone());
        secrets
            .seal(&acme(), &SecretString::from("a"))
            .await
            .unwrap();
        // Forget the token as a restart of OpenBao would make it worthless.
        *secrets.0.as_ref().unwrap().token.lock().await =
            Some((SecretString::from("stale"), Instant::now() + DEADLINE));
        secrets
            .seal(&acme(), &SecretString::from("b"))
            .await
            .unwrap();

        std::fs::write(&file, "not-the-workload").unwrap();
        *secrets.0.as_ref().unwrap().token.lock().await = None;
        assert!(matches!(
            secrets.seal(&acme(), &SecretString::from("c")).await,
            Err(SecretsError::Refused(_))
        ));
    }
}
