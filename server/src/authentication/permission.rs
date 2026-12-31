//! What a caller may do to an object: the permission matrix of
//! `docs/design/permissions.md`, in one function.
//!
//! A handler asks for an [`Action`] on an object — `caller.ensure(Action::Operate,
//! &connection)` — never for a role by name, and what it gets back is an
//! [`Authorized`] witness, which every function that changes the object takes as
//! an argument: forgetting to ask no longer compiles. [`Caller::may`] is the
//! policy decision point, a pure function of the caller's workspace role, the
//! workspace's settings, the object's owner and the caller's grant on it — RBAC
//! for the workspace (Owner ⊃ Member) and Zanzibar-style tuples for a graph
//! (`graph_grants`, Writer ⊃ Reader). Each object has one owner — a person's
//! `sub`, or [`Actor::workspace`] for what the workspace declares — as Unity
//! Catalog's securables do; the owner is not who created it, which
//! [`Provenance`](crate::domain::Provenance) keeps and never changes.
//!
//! *What would reverse it:* policies a customer writes, or grants that cross
//! Kanzo's products. Then a shared policy engine (OpenFGA, Cedar), with this
//! function as its one client.

use serde::Serialize;
use utoipa::ToSchema;

use super::role::{Caller, GraphAccess, Role};
use crate::domain::Actor;
use crate::error::Refusal;

/// The permission vocabulary, from least to most.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Action {
    /// See the object and its status.
    Read,
    /// Build on it: an external location's files listed or read (READ FILES);
    /// a completed graph's output read.
    Use,
    /// Change its status, not its configuration: an external location's files
    /// written (WRITE FILES), a graph run again.
    Operate,
    /// Change its configuration: edit, rename, delete; an external location's
    /// test and grants; a graph's rules and dashboard.
    Manage,
}

/// What kind of object a permission is asked of: the matrix has a row for each.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    /// An external location: a path, the credential that reaches it, and who
    /// reads and writes files there.
    ExternalLocation,
    /// A storage credential: a cloud identity, an Owner's alone.
    Credential,
    Graph,
    /// The assistant's conversation a graph is built from.
    Conversation,
}

impl Kind {
    fn noun(self) -> &'static str {
        match self {
            Kind::ExternalLocation => "external location",
            Kind::Credential => "storage credential",
            Kind::Graph => "graph",
            Kind::Conversation => "conversation",
        }
    }
}

/// An object permissions are asked of: what it is, who owns it, and what the
/// asking caller was granted on it (a graph's `graph_grants` row for them).
pub trait Securable {
    fn kind(&self) -> Kind;
    fn owner(&self) -> &Actor;
    /// The caller's own grant on this object; none on what takes no grants.
    fn granted(&self) -> GraphAccess {
        GraphAccess::None
    }
    /// What the caller was granted on an external location's files, and
    /// whether it is read-only; nothing on anything else.
    fn files(&self) -> Files {
        Files::default()
    }
}

/// READ FILES and WRITE FILES as the caller holds them on one external
/// location — granted to them, or to the workspace's Members while they are
/// one — and whether the location is read-only, which no grant overrides.
///
/// And whether it holds the managed storage: there a Member's grant opens
/// nothing, since what lies under it is graphs' outputs, each reached through
/// its graph and shared as the graph is — Unity Catalog's managed storage,
/// which no path-based access reaches either. An Owner still lists and opens
/// it. What would reverse it: managed storage on a path apart from what the
/// location's Members read, with the rule narrowed to that path.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Files {
    pub read: bool,
    pub write: bool,
    pub read_only: bool,
    pub managed: bool,
}

impl<T: Securable> Securable for &T {
    fn kind(&self) -> Kind {
        (*self).kind()
    }
    fn owner(&self) -> &Actor {
        (*self).owner()
    }
    fn granted(&self) -> GraphAccess {
        (*self).granted()
    }
    fn files(&self) -> Files {
        (*self).files()
    }
}

/// Proof that the caller was allowed what they asked of `T`: only
/// [`Caller::ensure`] makes one, and what changes an object asks for it.
#[must_use = "an authorization is the argument of what it authorizes"]
#[derive(Debug)]
pub struct Authorized<T>(T);

impl<T> Authorized<T> {
    /// For a check that is not an object's action — the Owner's own settings —
    /// made beside the type it authorizes ([`crate::workspaces::Settings`]).
    pub(crate) fn new(object: T) -> Self {
        Self(object)
    }

    pub fn object(&self) -> &T {
        &self.0
    }

    pub fn into_inner(self) -> T {
        self.0
    }
}

/// What the caller may do to an object beyond reading it, worked out for each
/// response: the interface draws what this says and does not re-derive it.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, ToSchema)]
pub struct Can {
    /// Build on it: read a source, or a graph's output.
    #[serde(rename = "use")]
    pub use_: bool,
    /// Test it, or run it (again).
    pub operate: bool,
    /// Change, rename or delete it; a graph's rules, dashboard and who it is shared with.
    pub manage: bool,
}

impl Caller {
    /// The role the caller holds on a graph: the widest of three — Writer for
    /// an Owner or the graph's own owner, the workspace's default access for a
    /// Member, and their grant. A guest holds their grant alone, and never more
    /// than Reader: they are not a member, so neither the implicit role nor the
    /// default reaches them, and a Writer grant to one is never honoured.
    pub fn access(&self, graph: &impl Securable) -> GraphAccess {
        let owner = graph.owner();
        let owns = !owner.is_workspace() && owner.id == self.user_id;
        match self.role {
            Some(Role::Owner) => GraphAccess::Writer,
            Some(Role::Member) if owns => GraphAccess::Writer,
            Some(Role::Member) => self.settings.default_graph_access.max(graph.granted()),
            None => graph.granted().min(GraphAccess::Reader),
        }
    }

    /// Whether the caller may take `action` on `object`. The whole matrix:
    ///
    /// | | read | use | operate | manage |
    /// |---|---|---|---|---|
    /// | external location | member | Owner, READ FILES | Owner, WRITE FILES; never read-only | its owner, Owner |
    /// | storage credential | Owner | Owner | Owner | Owner |
    /// | graph | Reader | Reader | Writer | Writer |
    /// | conversation | member | — | — | its owner, Owner |
    ///
    /// A guest holds no privilege on a location: what they read is a graph
    /// shared with them, whose output is reached through the graph.
    pub fn may(&self, action: Action, object: &impl Securable) -> bool {
        let owner = self.holds(Role::Owner);
        let member = self.holds(Role::Member);
        let theirs = !object.owner().is_workspace() && object.owner().id == self.user_id;
        let files = object.files();
        match (object.kind(), action) {
            (Kind::Graph, Action::Read | Action::Use) => self.access(object) >= GraphAccess::Reader,
            (Kind::Graph, Action::Operate | Action::Manage) => {
                self.access(object) >= GraphAccess::Writer
            }
            (Kind::ExternalLocation, Action::Read) => member,
            (Kind::ExternalLocation, Action::Use) => {
                owner || (member && files.read && !files.managed)
            }
            (Kind::ExternalLocation, Action::Operate) => {
                !files.read_only && (owner || (member && files.write && !files.managed))
            }
            (Kind::Credential, _) => owner,
            (Kind::ExternalLocation | Kind::Conversation, Action::Manage) => {
                owner || (member && theirs)
            }
            (Kind::Conversation, Action::Read) => member,
            (Kind::Conversation, Action::Use | Action::Operate) => false,
        }
    }

    /// Whether the caller may create an object of `kind`: a graph if they are an
    /// Owner, or a Member the workspace lets create them; a conversation if they
    /// are a member; an external location or a storage credential if they are
    /// an Owner — Unity Catalog's CREATE EXTERNAL LOCATION and CREATE STORAGE
    /// CREDENTIAL, which a workspace admin holds. A location reaches whatever
    /// its credential reaches, so who may name a credential is who may make one.
    pub fn may_create(&self, kind: Kind) -> bool {
        match kind {
            Kind::Graph => {
                self.holds(Role::Owner)
                    || (self.holds(Role::Member) && self.settings.members_create_graphs)
            }
            Kind::Conversation => self.holds(Role::Member),
            Kind::ExternalLocation | Kind::Credential => self.holds(Role::Owner),
        }
    }

    /// [`Self::may`], as the witness of it, or `rbac/forbidden` saying who may.
    pub fn ensure<T: Securable>(
        &self,
        action: Action,
        object: T,
    ) -> Result<Authorized<T>, Refusal> {
        if self.may(action, &object) {
            return Ok(Authorized(object));
        }
        let kind = object.kind();
        tracing::info!(authz = "deny:forbidden", resource = kind.noun(), ?action);
        Err(Refusal::forbidden(refusal(action, kind)))
    }

    /// [`Self::ensure`] for what changes nothing — a read, a credential vended
    /// — where there is no write to hand the witness to.
    pub fn check(&self, action: Action, object: &impl Securable) -> Result<(), Refusal> {
        self.ensure(action, object).map(|_| ())
    }

    /// [`Self::may_create`], as the witness of it, or `rbac/forbidden`.
    pub fn ensure_create(&self, kind: Kind) -> Result<Authorized<Kind>, Refusal> {
        if self.may_create(kind) {
            return Ok(Authorized(kind));
        }
        tracing::info!(
            authz = "deny:forbidden",
            resource = kind.noun(),
            action = "create"
        );
        Err(Refusal::forbidden(match kind {
            Kind::Graph => "Only an Owner may create graphs in this workspace".to_string(),
            Kind::ExternalLocation | Kind::Credential => {
                format!("Only an Owner may create a {}", kind.noun())
            }
            _ => format!("Only a member may create a {}", kind.noun()),
        }))
    }

    /// What the caller may do to an external location, for its view.
    pub fn can_location(&self, location: &impl Securable) -> crate::domain::LocationCan {
        crate::domain::LocationCan {
            read_files: self.may(Action::Use, location),
            write_files: self.may(Action::Operate, location),
            manage: self.may(Action::Manage, location),
        }
    }

    /// What the caller may do to `object`, for its view.
    pub fn can(&self, object: &impl Securable) -> Can {
        Can {
            use_: self.may(Action::Use, object),
            operate: self.may(Action::Operate, object),
            manage: self.may(Action::Manage, object),
        }
    }
}

/// Who may, said to who may not.
fn refusal(action: Action, kind: Kind) -> String {
    let noun = kind.noun();
    match (kind, action) {
        (Kind::ExternalLocation, Action::Use) => {
            "Reading files here takes READ FILES on this external location, and an Owner where it holds the managed storage".into()
        }
        (Kind::ExternalLocation, Action::Operate) => {
            "Writing files here takes WRITE FILES on an external location that is not read-only, and an Owner where it holds the managed storage"
                .into()
        }
        (Kind::Credential, _) => "Only an Owner may see or change a storage credential".into(),
        (Kind::Graph, Action::Read | Action::Use) => "This graph is not shared with you".into(),
        (Kind::Graph, _) => "Only a Writer of this graph may change or run it".into(),
        (_, Action::Manage) => format!("Only its owner or an Owner may change this {noun}"),
        (_, _) => format!("Only a member may use this {noun}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::authentication::role::{AccessToken, WorkspaceRef, WorkspaceSettings};

    #[derive(Debug)]
    struct Object(Kind, Actor, GraphAccess);

    impl Securable for Object {
        fn kind(&self) -> Kind {
            self.0
        }
        fn owner(&self) -> &Actor {
            &self.1
        }
        fn granted(&self) -> GraphAccess {
            self.2
        }
    }

    fn caller(sub: &str, role: Option<Role>) -> Caller {
        Caller {
            user_id: sub.into(),
            name: sub.into(),
            token: AccessToken::from("t"),
            workspace: WorkspaceRef {
                id: uuid::Uuid::nil(),
                alias: "acme".into(),
            },
            role,
            settings: WorkspaceSettings::default(),
        }
    }

    fn person(sub: &str) -> Actor {
        Actor {
            id: sub.into(),
            name: sub.into(),
        }
    }

    const OWNER: Option<Role> = Some(Role::Owner);
    const MEMBER: Option<Role> = Some(Role::Member);

    /// Every cell of the matrix, for a member, a member who owns the object,
    /// an Owner and a guest, none of them granted anything:
    /// `[read, use, operate, manage]`.
    #[test]
    fn the_matrix_cell_by_cell() {
        use Action::*;
        let cells = |kind: Kind, who: &Caller| {
            let object = Object(kind, person("u-mine"), GraphAccess::None);
            [Read, Use, Operate, Manage].map(|a| who.may(a, &object))
        };
        let member = caller("u-m", MEMBER);
        let mine = caller("u-mine", MEMBER);
        let owner = caller("u-o", OWNER);
        let guest = caller("u-g", None);
        let table = [
            (Kind::ExternalLocation, &member, [true, false, false, false]),
            (Kind::ExternalLocation, &mine, [true, false, false, true]),
            (Kind::ExternalLocation, &owner, [true, true, true, true]),
            (Kind::ExternalLocation, &guest, [false, false, false, false]),
            (Kind::Credential, &member, [false, false, false, false]),
            (Kind::Credential, &mine, [false, false, false, false]),
            (Kind::Credential, &owner, [true, true, true, true]),
            (Kind::Credential, &guest, [false, false, false, false]),
            (Kind::Graph, &member, [true, true, false, false]),
            (Kind::Graph, &mine, [true, true, true, true]),
            (Kind::Graph, &owner, [true, true, true, true]),
            (Kind::Graph, &guest, [false, false, false, false]),
            (Kind::Conversation, &member, [true, false, false, false]),
            (Kind::Conversation, &mine, [true, false, false, true]),
            (Kind::Conversation, &owner, [true, false, false, true]),
            (Kind::Conversation, &guest, [false, false, false, false]),
        ];
        // Each row is named by its place in the table, never by a caller's id.
        for (row, (kind, who, expected)) in table.into_iter().enumerate() {
            assert_eq!(cells(kind, who), expected, "row {row}: {kind:?}");
        }
    }

    /// The widest of the three: the Owner's implicit Writer, the default and the grant.
    #[test]
    fn a_members_access_is_the_default_or_their_grant_whichever_is_wider() {
        let graph = |granted| Object(Kind::Graph, person("u-x"), granted);
        let mut member = caller("u-m", MEMBER);
        assert_eq!(
            member.access(&graph(GraphAccess::None)),
            GraphAccess::Reader
        );
        assert_eq!(
            member.access(&graph(GraphAccess::Writer)),
            GraphAccess::Writer
        );
        member.settings.default_graph_access = GraphAccess::None;
        assert_eq!(member.access(&graph(GraphAccess::None)), GraphAccess::None);
        assert!(!member.may(Action::Read, &graph(GraphAccess::None)));
        assert_eq!(
            member.access(&graph(GraphAccess::Reader)),
            GraphAccess::Reader
        );
        member.settings.default_graph_access = GraphAccess::Writer;
        assert!(member.may(Action::Manage, &graph(GraphAccess::None)));
    }

    /// A guest reads what was shared with them and nothing more: a Writer grant
    /// reads as Reader, and no default reaches them.
    #[test]
    fn a_guest_holds_their_grant_and_never_more_than_reader() {
        let guest = caller("u-g", None);
        let shared = Object(Kind::Graph, person("u-x"), GraphAccess::Writer);
        assert_eq!(guest.access(&shared), GraphAccess::Reader);
        assert!(guest.may(Action::Read, &shared) && guest.may(Action::Use, &shared));
        assert!(!guest.may(Action::Operate, &shared) && !guest.may(Action::Manage, &shared));
        assert!(!guest.may_create(Kind::Graph));
    }

    /// What the workspace owns, no person does: a caller whose `sub` happened
    /// to spell `workspace` would manage nothing by it.
    #[test]
    fn what_the_workspace_owns_only_an_owner_manages() {
        let seeded = Located(Actor::workspace(), Files::default());
        let member = caller("workspace", MEMBER);
        assert!(!member.may(Action::Manage, &seeded));
        assert!(caller("u-o", OWNER).may(Action::Manage, &seeded));
    }

    struct Located(Actor, Files);

    impl Securable for Located {
        fn kind(&self) -> Kind {
            Kind::ExternalLocation
        }
        fn owner(&self) -> &Actor {
            &self.0
        }
        fn files(&self) -> Files {
            self.1
        }
    }

    /// READ FILES and WRITE FILES are what a Member holds on a location, and
    /// a read-only location is written by nobody, an Owner included. Where it
    /// holds the managed storage, a Member's grant opens nothing.
    #[test]
    fn files_are_read_and_written_as_granted_and_never_where_read_only() {
        let member = caller("u-m", MEMBER);
        let guest = caller("u-g", None);
        let owner = caller("u-o", OWNER);
        let granted = |read, write, read_only| {
            Located(
                person("u-x"),
                Files {
                    read,
                    write,
                    read_only,
                    managed: false,
                },
            )
        };
        let managed = Located(
            person("u-x"),
            Files {
                read: true,
                write: true,
                read_only: false,
                managed: true,
            },
        );
        let can =
            |who: &Caller, l: &Located| (who.may(Action::Use, l), who.may(Action::Operate, l));
        assert_eq!(can(&member, &granted(true, false, false)), (true, false));
        assert_eq!(can(&member, &granted(true, true, false)), (true, true));
        assert_eq!(can(&member, &granted(true, true, true)), (true, false));
        assert_eq!(can(&owner, &granted(false, false, false)), (true, true));
        assert_eq!(can(&owner, &granted(false, false, true)), (true, false));
        // A grant reaches a guest through no location: theirs is a shared graph.
        assert_eq!(can(&guest, &granted(true, true, false)), (false, false));
        assert_eq!(can(&member, &managed), (false, false));
        assert_eq!(can(&owner, &managed), (true, true));
    }

    #[test]
    fn creating_a_graph_is_the_owners_and_the_members_while_the_workspace_says_so() {
        let mut member = caller("u-m", MEMBER);
        assert!(member.may_create(Kind::Graph));
        member.settings.members_create_graphs = false;
        assert!(!member.may_create(Kind::Graph));
        assert!(caller("u-o", OWNER).may_create(Kind::Graph));
        assert!(!member.may_create(Kind::ExternalLocation));
        assert!(!member.may_create(Kind::Credential));
        assert!(caller("u-o", OWNER).may_create(Kind::ExternalLocation));
    }

    #[test]
    fn a_refusal_says_who_may() {
        let member = caller("u-m", MEMBER);
        let graph = Object(Kind::Graph, person("u-x"), GraphAccess::None);
        let refused = member.ensure(Action::Manage, &graph).unwrap_err();
        assert_eq!(refused.status, axum::http::StatusCode::FORBIDDEN);
        assert_eq!(
            member.can(&graph),
            Can {
                use_: true,
                operate: false,
                manage: false,
            }
        );
    }
}
