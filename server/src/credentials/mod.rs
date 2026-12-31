//! Storage credentials: the cloud identities a workspace trusts keasy as, an
//! Owner's alone. A credential holds no key and no path; an external location
//! names one, and the storage service acts as it.

pub mod persistence;

use crate::database::Tx;
use crate::domain::CredentialView;
use crate::error::{Refusal, ServerCode};

/// The credential `name`, or 404.
pub async fn named(tx: &mut Tx, name: &str) -> Result<CredentialView, Refusal> {
    persistence::get(tx, name)
        .await?
        .ok_or_else(|| Refusal::new(ServerCode::CredentialNotFound, "No such storage credential"))
}

/// The confused-deputy guard of an AWS credential: a random value keasy
/// generates when the credential is created, which the role's trust policy
/// requires, so that nobody else's keasy can assume the role by its ARN alone.
pub fn external_id() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}
