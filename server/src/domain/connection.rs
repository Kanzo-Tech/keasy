//! Connections: a storage location, by name. None of these types can hold a
//! secret, and none is stored: the storage service vends one per request.

use crate::authentication::permission::{Can, Kind, Securable};
use crate::authentication::role::Caller;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use super::{Actor, Provenance, ValidationReport};

/// A source is read through `@name/…`; the one sink is where graph output lands.
#[derive(
    Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq, ToSchema, strum::AsRefStr,
)]
#[serde(rename_all = "snake_case")]
#[strum(serialize_all = "snake_case")]
pub enum Direction {
    #[default]
    Source,
    Sink,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct StorageTarget {
    /// The prefix the connection is: `s3://bucket/prefix/`,
    /// `abfss://container@account.dfs.core.windows.net/prefix/` or `gs://bucket/prefix/`.
    #[schema(format = "uri")]
    pub url: String,
    #[serde(default)]
    pub direction: Direction,
    /// A source a member may write files into, as a Unity Catalog volume
    /// granted WRITE VOLUME: where files brought from a computer land. Never
    /// a sink, whose writes are its graphs'.
    #[serde(default)]
    pub uploads: bool,
}

impl StorageTarget {
    pub fn is_sink(&self) -> bool {
        self.direction == Direction::Sink
    }
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct ConnectionView {
    pub name: String,
    pub target: StorageTarget,
    /// Who owns it: its creator, or the workspace for what the instance
    /// declares. Its owner or a workspace owner manages it; the sink is a workspace owner's.
    pub owner: Actor,
    #[serde(flatten)]
    pub provenance: Provenance,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub validation: Option<ValidationReport>,
    /// What the caller may do to it: test it (any member; the sink, a workspace owner),
    /// and manage it (its owner or a workspace owner; the sink, a workspace owner).
    pub can: Can,
}

impl Securable for ConnectionView {
    fn kind(&self) -> Kind {
        if self.target.is_sink() {
            Kind::Sink
        } else {
            Kind::Source
        }
    }

    fn owner(&self) -> &Actor {
        &self.owner
    }
}

impl ConnectionView {
    /// The connection as `caller` sees it: [`Self::can`] filled in.
    pub fn seen_by(mut self, caller: &Caller) -> Self {
        self.can = caller.can(&self);
        self
    }
}
