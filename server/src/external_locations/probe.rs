//! Test connection: prove an external location does what keasy will ask of
//! it — LIST under it, and WRITE under it unless it is read-only — with the
//! credentials the storage service vends for it, to the person who asked. A
//! store that hangs answers the request as `store/silent` before the
//! request's own deadline fires.

use futures::StreamExt;
use object_store::PutPayload;

use crate::domain::{Access, Check, Operation, Outcome, ValidationReport};
use crate::storage_client::{Asker, Reach, STORE_DEADLINE, StoreFailure, bounded, refused};

/// The object a write test leaves, the same one each time: a write
/// credential cannot delete, so the test leaves one object behind and never a
/// second.
pub const PROBE_OBJECT: &str = ".keasy-validate";

fn check(operation: Operation, outcome: Result<Option<String>, String>) -> Check {
    match outcome {
        Ok(message) => Check {
            operation,
            result: Outcome::Pass,
            message,
        },
        Err(message) => Check {
            operation,
            result: Outcome::Fail,
            message: Some(message),
        },
    }
}

/// A refusal is the check's answer; a silence, and a path the credential
/// cannot open, are the whole request's.
fn failed(e: StoreFailure) -> Result<String, StoreFailure> {
    match e {
        StoreFailure::Refused(message) => Ok(message),
        other => Err(other),
    }
}

/// LIST under the location: the first page is proof enough.
async fn list(asker: Asker<'_>, reach: &Reach) -> Result<Check, StoreFailure> {
    let location = &reach.location;
    let listed = bounded(STORE_DEADLINE, async {
        let credential = match asker.vend(reach, Access::Read).await {
            Ok(credential) => credential,
            Err(e) => return Ok(Err(failed(e)?)),
        };
        let store = match crate::storage_client::store(&credential, location) {
            Ok(store) => store,
            Err(e) => return Ok(Err(e)),
        };
        match store.list(location.path()).next().await {
            Some(Err(e)) => Ok(Err(refused(e)?)),
            _ => Ok(Ok(None)),
        }
    })
    .await?;
    Ok(check(Operation::List, listed))
}

/// WRITE [`PROBE_OBJECT`] under the location: a listing would only prove the
/// credential can read.
async fn write(asker: Asker<'_>, reach: &Reach) -> Result<Check, StoreFailure> {
    let location = &reach.location;
    let wrote = bounded(STORE_DEADLINE, async {
        let credential = match asker.vend(reach, Access::Write).await {
            Ok(credential) => credential,
            Err(e) => return Ok(Err(failed(e)?)),
        };
        let store = match crate::storage_client::store(&credential, location) {
            Ok(store) => store,
            Err(e) => return Ok(Err(e)),
        };
        match store
            .put(&location.path().child(PROBE_OBJECT), PutPayload::new())
            .await
        {
            Ok(()) => Ok(Ok(None)),
            Err(e) => Ok(Err(refused(e)?)),
        }
    })
    .await?;
    Ok(check(Operation::Write, wrote))
}

/// The location tested for the person who asks: LIST, and WRITE unless it is
/// read-only. A store that does not answer, or a path its credential cannot
/// open, is the whole answer, not a failed check.
pub async fn location(
    asker: Asker<'_>,
    reach: &Reach,
    read_only: bool,
) -> Result<ValidationReport, StoreFailure> {
    let mut results = vec![list(asker, reach).await?];
    if !read_only {
        results.push(write(asker, reach).await?);
    }
    Ok(ValidationReport {
        at: crate::domain::now_iso8601(),
        results,
        by: None,
    })
}

/// A credential tested on its own: whether keasy can act as it, before any
/// path — Unity Catalog's Validate.
pub async fn credential(
    asker: Asker<'_>,
    identity: &crate::domain::Identity,
) -> Result<ValidationReport, StoreFailure> {
    let outcome = match asker.validate(identity).await {
        Ok(()) => Ok(None),
        Err(e) => Err(failed(e)?),
    };
    Ok(ValidationReport {
        at: crate::domain::now_iso8601(),
        results: vec![check(Operation::Assume, outcome)],
        by: None,
    })
}
