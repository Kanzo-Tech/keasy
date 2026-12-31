//! The storage every new workspace starts with.
//!
//! `KEASY_BOOTSTRAP_FILE` names a JSON file in the API's own request formats:
//!
//! ```json
//! { "credentials": [CreateCredentialRequest…],
//!   "external_locations": [CreateExternalLocationRequest + "grants"…],
//!   "managed_storage": ManagedStorage }
//! ```
//!
//! ensured in a workspace when its first member arrives and keasy provisions
//! it. Each takes the path the API does — parse, check the credential's cloud
//! and for overlap, store — so the declaration and the API cannot drift, but
//! none is tested: the first test is someone's. Owned by the workspace, so only
//! an Owner changes one. A location's `grants` are added to the READ FILES its
//! Members get anyway. Non-fatal: what fails is logged and skipped.
//!
//! *What would reverse it:* a deployment with nothing to give every workspace
//! alike, where each Owner creates their own credentials and locations in
//! Settings. Then the file is left out, and nothing here runs.

use serde::Deserialize;
use tracing::{error, info};
use uuid::Uuid;

use crate::authentication::permission::{Authorized, Kind};
use crate::database::{Database, Tx};
use crate::domain::{Actor, Identity, ManagedStorage, PermissionsChange};
use crate::external_locations::{Commit, Holder, Proposed};
use crate::routes::credentials::CreateCredentialRequest;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Declared {
    #[serde(default)]
    credentials: Vec<CreateCredentialRequest>,
    #[serde(default)]
    external_locations: Vec<DeclaredLocation>,
    #[serde(default)]
    managed_storage: Option<ManagedStorage>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DeclaredLocation {
    name: String,
    url: String,
    credential: String,
    #[serde(default)]
    read_only: bool,
    #[serde(default)]
    comment: Option<String>,
    #[serde(default)]
    grants: Vec<PermissionsChange>,
}

/// One declaration in a transaction of its own: what fails rolls back alone.
async fn ensure<F>(db: &Database, workspace: Uuid, what: &str, f: F)
where
    F: AsyncFnOnce(&mut Tx) -> Result<(), String>,
{
    let mut tx = match db.begin(workspace, &Actor::bootstrap().id).await {
        Ok(tx) => tx,
        Err(e) => return error!(error = %e, "bootstrap: no transaction"),
    };
    match f(&mut tx).await {
        Ok(()) => match tx.commit().await {
            Ok(()) => info!(%what, "declared storage ready"),
            Err(e) => error!(%what, error = %e, "declared storage: not stored"),
        },
        Err(e) => error!(%what, error = %e, "declared storage: rejected"),
    }
}

pub async fn ensure_declared(db: &Database, workspace: Uuid, path: &str) {
    let declared = match std::fs::read(path)
        .map_err(|e| e.to_string())
        .and_then(|bytes| serde_json::from_slice::<Declared>(&bytes).map_err(|e| e.to_string()))
    {
        Ok(declared) => declared,
        Err(e) => return error!(%path, error = %e, "bootstrap file: skipped"),
    };
    let by = Actor::bootstrap();

    for credential in declared.credentials {
        let name = credential.name.clone();
        ensure(db, workspace, &name, async |tx| {
            let mut identity = credential.identity;
            identity.validate()?;
            if let Identity::Aws(role) = &mut identity {
                role.external_id = crate::credentials::external_id();
            }
            // The workspace declares it: no person asked, so no person is authorized.
            crate::credentials::persistence::insert(
                tx,
                &Authorized::new(Kind::Credential),
                &credential.name,
                &identity,
                credential.comment.as_deref(),
                &by,
            )
            .await
            .map_err(|e| e.to_string())
        })
        .await;
    }

    for location in declared.external_locations {
        let name = location.name.clone();
        ensure(db, workspace, &name, async |tx| {
            let made = crate::external_locations::create(
                tx,
                &Authorized::new(Kind::ExternalLocation),
                Proposed {
                    name: location.name,
                    url: location.url,
                    credential: location.credential,
                    read_only: location.read_only,
                    comment: location.comment,
                },
                &by,
                None,
                Commit::Store,
            )
            .await
            .map_err(|e| e.body.detail.clone())?;
            crate::external_locations::grants::change(
                tx,
                Authorized::new(&made),
                &location.grants,
                &by,
            )
            .await
            .map_err(|e| e.to_string())
        })
        .await;
    }

    if let Some(managed) = declared.managed_storage {
        ensure(db, workspace, "managed storage", async |tx| {
            let path = crate::external_locations::managed::path(&managed.path)?;
            let at = crate::external_locations::persistence::get(
                tx,
                Holder::NOBODY,
                &managed.external_location,
            )
            .await
            .map_err(|e| e.to_string())?
            .ok_or_else(|| format!("no external location {:?}", managed.external_location))?;
            if at.read_only {
                return Err(format!("{:?} is read-only", at.name));
            }
            crate::external_locations::managed::put(
                tx,
                Authorized::new(crate::workspaces::Settings),
                &at.name,
                &path,
            )
            .await
            .map_err(|e| e.to_string())
        })
        .await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The development stack's file is read as the server reads it.
    #[test]
    fn the_dev_bootstrap_is_a_declaration() {
        let declared: Declared =
            serde_json::from_str(include_str!("../../infra/dev/bootstrap.json")).unwrap();
        assert_eq!(declared.external_locations.len(), 3);
        assert!(declared.managed_storage.is_some());
    }
}
