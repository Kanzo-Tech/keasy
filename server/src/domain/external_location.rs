//! Unity Catalog's external location and storage credential, as keasy shows
//! them. None of these types holds a secret, and none is a credential that
//! opens anything: the storage service vends one per request, as the
//! location's storage credential.

use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use super::{Actor, Cloud, Identity, Privilege, Provenance, ValidationReport};
use crate::authentication::permission::{Files, Kind, Securable};
use crate::authentication::role::Caller;

/// A path in object storage and the credential that reaches it: what a
/// program reads as `@name/…`, and where files are uploaded.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct ExternalLocationView {
    /// What programs write after `@`, and the location's key.
    pub name: String,
    /// The prefix: `s3://bucket/prefix/`,
    /// `abfss://container@account.dfs.core.windows.net/prefix/` or
    /// `gs://bucket/prefix/`, canonical.
    #[schema(format = "uri")]
    pub url: String,
    /// The storage credential that reaches it, by name.
    pub credential: String,
    /// Unity Catalog's read-only location: nobody writes files under it.
    pub read_only: bool,
    /// Whether it is the workspace's managed storage, where graphs land.
    pub managed: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub comment: Option<String>,
    /// Who owns it: its creator, or the workspace for what it starts with.
    pub owner: Actor,
    #[serde(flatten)]
    pub provenance: Provenance,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub validation: Option<ValidationReport>,
    /// What the caller may do: read files, write files, and manage it (edit,
    /// test, delete, grant).
    pub can: LocationCan,
    /// What the caller was granted on it, directly or as a Member.
    #[serde(skip)]
    pub granted: Files,
}

/// What the caller may do to an external location.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, ToSchema)]
pub struct LocationCan {
    pub read_files: bool,
    pub write_files: bool,
    pub manage: bool,
}

impl Securable for ExternalLocationView {
    fn kind(&self) -> Kind {
        Kind::ExternalLocation
    }

    fn owner(&self) -> &Actor {
        &self.owner
    }

    fn files(&self) -> Files {
        Files {
            read_only: self.read_only,
            managed: self.managed,
            ..self.granted
        }
    }
}

impl ExternalLocationView {
    /// The location as `caller` sees it: [`Self::can`] filled in.
    pub fn seen_by(mut self, caller: &Caller) -> Self {
        self.can = caller.can_location(&self);
        self
    }
}

/// A storage credential, as an Owner sees it. It holds no key: the identity
/// is a role, an app registration or a service account the workspace's cloud
/// trusts keasy as.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct CredentialView {
    pub name: String,
    pub cloud: Cloud,
    #[serde(flatten)]
    pub identity: Identity,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub comment: Option<String>,
    /// How many external locations name it.
    pub used_by: i64,
    pub owner: Actor,
    #[serde(flatten)]
    pub provenance: Provenance,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub validation: Option<ValidationReport>,
}

impl Securable for CredentialView {
    fn kind(&self) -> Kind {
        Kind::Credential
    }

    fn owner(&self) -> &Actor {
        &self.owner
    }
}

/// Who a privilege is granted to: the workspace's Members as a group, or one
/// person by their Keycloak `sub`. Unity Catalog's principal, named apart from
/// `routes::access::Principal`, the person a graph is shared with, since the
/// published schema holds one type per name.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, ToSchema)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Grantee {
    Members,
    Person {
        id: String,
        /// What the workspace last saw them called. Read-only: a request's is
        /// never read, as a grant is stored by `id` alone.
        #[serde(default)]
        #[schema(read_only)]
        display_name: String,
    },
}

impl Grantee {
    /// The two columns a grant stores it as.
    pub fn columns(&self) -> (&'static str, Option<&str>) {
        match self {
            Self::Members => ("members", None),
            Self::Person { id, .. } => ("person", Some(id)),
        }
    }
}

/// One principal's privileges on a location: Unity Catalog's
/// `PrivilegeAssignment`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema)]
pub struct PrivilegeAssignment {
    pub principal: Grantee,
    pub privileges: Vec<Privilege>,
}

/// A location's grants: Unity Catalog's `PermissionsList`. An Owner holds
/// every privilege implicitly and is never listed.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct Permissions {
    pub privilege_assignments: Vec<PrivilegeAssignment>,
}

/// One change to a location's grants: Unity Catalog's `PermissionsChange`.
#[derive(Debug, Clone, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct PermissionsChange {
    pub principal: Grantee,
    #[serde(default)]
    pub add: Vec<Privilege>,
    #[serde(default)]
    pub remove: Vec<Privilege>,
}

/// Where keasy writes graphs: Unity Catalog's managed location of a catalog,
/// with the workspace as the catalog.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct ManagedStorage {
    /// A read-write external location.
    pub external_location: String,
    /// A path within it; empty for its root. No `.`, `..` or empty segment.
    #[serde(default)]
    pub path: String,
    /// The prefix graphs land under, worked out for each response.
    #[serde(default, skip_deserializing)]
    pub url: String,
}
