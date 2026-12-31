//! Who may call a handler, read off the verified token and the workspace the
//! request addresses.
//!
//! Two roles in a workspace, **Owner ⊃ Member** (#222): who administers it and
//! who belongs to it. They are this application's client roles, declared once as
//! Keycloak composites (`compose.yaml`, `x-application`: `owner` holds `member`)
//! and mapped by each organization onto its groups, so the token carries the
//! expanded set inside the organization's entry. On a graph there are two more,
//! **Writer ⊃ Reader** ([`GraphAccess`]), which keasy keeps (`graph_grants`); the
//! workspace role gives a graph only two things: an Owner is Writer of every
//! graph, and a Member holds the workspace's default access (Reader unless the
//! Owner says otherwise). Someone with neither role is a guest: they reach only
//! the read routes of a graph shared with them, and only as Reader (#238).
//!
//! A route states who it admits by taking [`Member`], [`Owner`] or [`Anyone`]
//! (a member, or a guest); what it may do to one object it asks as an action,
//! [`Caller::may`](super::permission), never as a role.

use std::ops::Deref;

use axum::extract::FromRequestParts;
use axum::http::request::Parts;
use secrecy::SecretString;
use uuid::Uuid;

use super::middleware::AuthenticatedUser;
use crate::database::{Database, DbResult, Tx};
use crate::domain::Actor;
use crate::error::{Refusal, ServerCode};

/// A role in a workspace, least first: an Owner is a Member too.
#[derive(
    Clone,
    Copy,
    Debug,
    PartialEq,
    Eq,
    PartialOrd,
    Ord,
    serde::Serialize,
    serde::Deserialize,
    utoipa::ToSchema,
    strum::EnumIter,
    strum::AsRefStr,
    strum::EnumString,
)]
#[serde(rename_all = "lowercase")]
#[strum(serialize_all = "lowercase")]
pub enum Role {
    Member,
    Owner,
}

impl Role {
    pub fn name(self) -> &'static str {
        match self {
            Role::Member => "member",
            Role::Owner => "owner",
        }
    }

    /// The widest of the roles a claim names, or `None` for no role here. The
    /// token carries composites expanded, so `owner` arrives with `member`; a
    /// name this application does not declare is ignored.
    pub fn from_claim<'a>(names: impl IntoIterator<Item = &'a str>) -> Option<Role> {
        names.into_iter().filter_map(|n| n.parse().ok()).max()
    }
}

/// A role on one graph, or the lack of one, least first: a Writer reads too.
/// What a workspace gives its Members by default is one of these, `none`
/// included; a grant is Reader or Writer.
#[derive(
    Clone,
    Copy,
    Debug,
    Default,
    PartialEq,
    Eq,
    PartialOrd,
    Ord,
    serde::Serialize,
    serde::Deserialize,
    utoipa::ToSchema,
    strum::AsRefStr,
    strum::EnumString,
)]
#[serde(rename_all = "lowercase")]
#[strum(serialize_all = "lowercase")]
pub enum GraphAccess {
    #[default]
    None,
    Reader,
    Writer,
}

/// Why a handler refused its caller. Opaque on purpose.
#[derive(Debug)]
pub enum RbacError {
    AuthRequired,
    Unaddressed,
    NoMembership,
    InsufficientRole,
}

impl From<RbacError> for Refusal {
    fn from(e: RbacError) -> Self {
        match e {
            RbacError::AuthRequired => {
                Refusal::new(ServerCode::AuthSessionRequired, "Authentication required")
            }
            RbacError::Unaddressed => Refusal::new(
                ServerCode::WorkspaceUnaddressed,
                "The request names no workspace",
            ),
            RbacError::NoMembership => {
                Refusal::new(ServerCode::RbacNoMembership, "No role in this workspace")
            }
            RbacError::InsufficientRole => {
                Refusal::new(ServerCode::RbacInsufficientRole, "Insufficient permissions")
            }
        }
    }
}

/// The access token a request came with, verified, kept to forward as it came:
/// the storage service vends to the person it names, not to this server.
/// Never logged.
#[derive(Clone, Debug)]
pub struct AccessToken(pub SecretString);

impl From<&str> for AccessToken {
    fn from(token: &str) -> Self {
        Self(SecretString::from(token))
    }
}

/// The workspace a request addresses: the Keycloak organization's id and alias.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WorkspaceRef {
    pub id: Uuid,
    pub alias: String,
}

/// What the workspace's Owner decides about everyone else in it.
#[derive(
    Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize, utoipa::ToSchema,
)]
#[serde(deny_unknown_fields)]
pub struct WorkspaceSettings {
    /// What a Member holds on a graph nobody shared with them: Reader unless said (#225).
    pub default_graph_access: GraphAccess,
    /// Whether a Member who is not an Owner creates graphs (#232).
    pub members_create_graphs: bool,
    /// Whether a graph may be shared read-only with someone outside the workspace (#227).
    pub outside_collaborators: bool,
    /// Whether a Member may bring their own AI key.
    pub personal_ai: bool,
}

impl Default for WorkspaceSettings {
    fn default() -> Self {
        Self {
            default_graph_access: GraphAccess::Reader,
            members_create_graphs: true,
            outside_collaborators: true,
            personal_ai: false,
        }
    }
}

/// Who is calling, in which workspace, and as what.
#[derive(Clone, Debug)]
pub struct Caller {
    /// The Keycloak `sub`.
    pub user_id: String,
    /// Their display name, kept with what they write. Never logged.
    pub name: String,
    /// The token they called with.
    pub token: AccessToken,
    pub workspace: WorkspaceRef,
    /// Their role in it, or `None` for a guest.
    pub role: Option<Role>,
    /// The workspace's settings, as this request found them.
    pub settings: WorkspaceSettings,
}

impl Caller {
    /// The caller as what they write records them.
    pub fn actor(&self) -> Actor {
        Actor {
            id: self.user_id.clone(),
            name: self.name.clone(),
        }
    }

    pub fn holds(&self, role: Role) -> bool {
        self.role.is_some_and(|held| held >= role)
    }

    /// For a minimum that depends on the request, not the route.
    pub fn require(&self, role: Role) -> Result<(), Refusal> {
        if self.holds(role) {
            return Ok(());
        }
        tracing::info!(authz = "deny:insufficient-role", required = role.name());
        Err(RbacError::InsufficientRole.into())
    }

    /// A transaction in the caller's workspace, on their behalf: the one door
    /// to the database, so nothing is read or written without saying for whom.
    pub async fn begin(&self, db: &Database) -> DbResult<Tx> {
        db.begin(self.workspace.id, &self.user_id).await
    }
}

/// The caller, admitted if they hold `min` — or, with `None`, a guest too.
fn admit(parts: &Parts, min: Option<Role>) -> Result<Caller, Refusal> {
    let user = parts
        .extensions
        .get::<AuthenticatedUser>()
        .ok_or(RbacError::AuthRequired)?;
    let Some(here) = &user.workspace else {
        return Err(if user.addressed {
            RbacError::NoMembership
        } else {
            RbacError::Unaddressed
        }
        .into());
    };
    if here.role.is_none() && !(min.is_none() && here.guest) {
        tracing::info!(authz = "deny:no-membership");
        return Err(RbacError::NoMembership.into());
    }
    let caller = Caller {
        user_id: user.user_id.clone(),
        name: user.name.clone(),
        token: user.token.clone(),
        workspace: here.workspace.clone(),
        role: here.role,
        settings: here.settings,
    };
    if let Some(min) = min {
        caller.require(min)?;
    }
    Ok(caller)
}

macro_rules! admits {
    ($(#[$doc:meta])* $name:ident, $min:expr) => {
        $(#[$doc])*
        pub struct $name(pub Caller);

        impl Deref for $name {
            type Target = Caller;
            fn deref(&self) -> &Caller {
                &self.0
            }
        }

        impl<S: Send + Sync> FromRequestParts<S> for $name {
            type Rejection = Refusal;

            async fn from_request_parts(parts: &mut Parts, _: &S) -> Result<Self, Refusal> {
                admit(parts, $min).map($name)
            }
        }
    };
}

admits!(
    /// Admits a member of the workspace, an Owner included.
    Member,
    Some(Role::Member)
);
admits!(
    /// Admits an Owner: who administers the workspace.
    Owner,
    Some(Role::Owner)
);
admits!(
    /// Admits a member, or a guest someone shared a graph with: the read routes
    /// of a graph, and nothing else. What they may see is still each object's
    /// to say ([`Caller::may`](super::permission)).
    Anyone,
    None
);

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_claim_reads_as_its_widest_role_declared_here() {
        assert_eq!(
            Role::from_claim(["member", "owner", "uma_authorization"]),
            Some(Role::Owner)
        );
        assert_eq!(Role::from_claim(["member"]), Some(Role::Member));
        assert_eq!(Role::from_claim(["admin", "editor", "reader"]), None);
    }

    #[test]
    fn an_owner_holds_member_and_access_is_ordered() {
        assert!(Role::Owner > Role::Member);
        assert!(
            GraphAccess::Writer > GraphAccess::Reader && GraphAccess::Reader > GraphAccess::None
        );
        assert_eq!(
            serde_json::to_value(WorkspaceSettings::default()).unwrap(),
            serde_json::json!({
                "default_graph_access": "reader",
                "members_create_graphs": true,
                "outside_collaborators": true,
                "personal_ai": false,
            })
        );
    }
}
