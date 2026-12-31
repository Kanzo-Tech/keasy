//! The connections every new workspace starts with.
//!
//! `KEASY_BOOTSTRAP_FILE` names a JSON file in the API's own request format:
//! `{"connections": [CreateConnectionRequest…]}`, ensured in a workspace when
//! its first member arrives and keasy provisions it. Each takes the path the API
//! does — parse, check for overlap, store — so the declaration and the API
//! cannot drift, but none is probed: the first test is someone's. Owned by the
//! workspace, so only an Owner changes one. Non-fatal: one that fails is logged
//! and skipped.
//!
//! *What would reverse it:* each workspace's storage declared in its own
//! Settings (the storage thread's external locations), when a deployment has
//! nothing to give every workspace alike.

use serde::Deserialize;
use tracing::{error, info};
use uuid::Uuid;

use crate::authentication::permission::{Authorized, Kind};
use crate::database::Database;
use crate::domain::Actor;
use crate::routes::connections::CreateConnectionRequest;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Declared {
    #[serde(default)]
    connections: Vec<CreateConnectionRequest>,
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
    for request in declared.connections {
        let name = request.name.clone();
        let kind = if request.target.is_sink() {
            Kind::Sink
        } else {
            Kind::Source
        };
        // The workspace declares it: no person asked, so no person is authorized.
        let may = Authorized::new(kind);
        let mut tx = match db.begin(workspace, &by.id).await {
            Ok(tx) => tx,
            Err(e) => return error!(error = %e, "bootstrap: no transaction"),
        };
        let made = crate::connections::create(
            &mut tx,
            &may,
            request.name,
            request.target,
            &by,
            None,
            crate::connections::Commit::Store,
        )
        .await;
        match made {
            Ok(_) => match tx.commit().await {
                Ok(()) => info!(%name, "declared connection ready"),
                Err(e) => error!(%name, error = %e, "declared connection: not stored"),
            },
            Err(e) => error!(%name, error = ?e, "declared connection: rejected"),
        }
    }
}
