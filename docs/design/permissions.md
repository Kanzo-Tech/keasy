# Permissions

Status: implemented — two workspace roles, a graph's access per person (the workspace's default or a
grant), guests from outside, the matrix, the web drawing it. The Share dialog that writes the grants
is the web's next step; transfer of ownership is not built.

## References

- **Grafana** ([roles and permissions](https://grafana.com/docs/grafana/latest/administration/roles-and-permissions/)):
  org roles, and per-folder and per-dashboard permissions that raise or lower them. This is keasy's
  *shape*: workspace roles, plus per-object grants.
- **Google Drive** and **Notion** sharing: a person is an owner, a writer or a reader of one object,
  and someone from outside the organization can be shown one object and nothing else. This is the
  grant's *vocabulary*: Reader and Writer, and guests.
- **Databricks Unity Catalog** ([ownership](https://docs.databricks.com/data-governance/unity-catalog/manage-privileges/ownership.html),
  [privileges](https://docs.databricks.com/aws/en/data-governance/unity-catalog/access-control/permissions-concepts)):
  every securable has exactly one owner — a user, a group or a service principal — and ownership is
  transferable; `MANAGE` is granted to many; using a securable (`USE`, `READ FILES`, using a storage
  credential) is separate from managing it. keasy already vends UC-style temporary path credentials,
  so these are its *semantics*: one owner, a system owner for what the system made, use apart from
  manage, and an explicit grant to use a credential.
- **Google Cloud IAM** ([roles](https://cloud.google.com/iam/docs/roles-overview)) and **Kubernetes
  RBAC** ([docs](https://kubernetes.io/docs/reference/access-authn-authz/rbac/)): code asks for a
  *permission* (`verb` on a resource); roles are bundles of permissions; granting is a verb of its
  own. This is keasy's *discipline*: a handler asks `caller.may(Action, &object)`, never a role name.
- Considered and not taken: GitHub's five repository roles (an "operator" role is not needed, see
  decision 4), Snowflake's role-owned objects (the `workspace` principal plays that part),
  Zanzibar/OpenFGA as a service (too much for one shared resource type; grants are a local table,
  `graph_grants`, under the same Row-Level Security as every row), Keycloak Authorization Services
  (per-object policy belongs to keasy's data, not the IdP).

## Vocabulary

| Action | Means |
|---|---|
| **read** | See the object and its status. |
| **use** | Build on it: a source in a graph, its files listed or read; a completed graph's output read. |
| **operate** | Change its status, not its configuration: test a connection; run or re-run a graph. |
| **manage** | Change its configuration: edit, rename, delete; a graph's rules and dashboard. |

Stopping a run is its own case: its runner, or whoever manages the graph.

## Roles

| Role | In the workspace |
|---|---|
| member | create graphs (while the workspace's `members_create_graphs` holds), sources and conversations; **use** and **operate** sources; **manage** what they own; on another's graph, the workspace's default access or a grant |
| owner | member, plus **manage** everything — every graph is theirs to write, the workspace's own objects and the sink included — and the workspace's settings and its guests |

The roles are Keycloak client roles, `owner` a composite of `member` (`compose.yaml`, `x-application`),
read per organization from the token (`organization[alias].resource_access.keasy.roles`). Membership is
the organization's: who is in it, and in which group, is Keycloak's console, and a keasy owner is not an
organization admin.

### A graph's access

What a person may do with one graph is a **GraphAccess**, `none < reader < writer`, worked out as:

| Who | Access |
|---|---|
| a workspace owner | writer |
| the graph's owner | writer |
| another member | the greater of the workspace's `default_graph_access` (reader unless an owner changes it) and their grant |
| a guest | their grant, never more than reader |

Reader reads the graph and uses its completed output; writer operates (runs) and manages it, and
shares it. A **grant** (`graph_grants`: graph, `sub`, reader or writer) is given by a writer
(`PUT /v1/graphs/{id}/grants/{sub}`), and `GET /v1/graphs/{id}/access` lists who may read the graph
and why (`owner`, `workspace_owner`, `default`, `grant`).

### Guests

A **guest** holds no role in the organization: someone from outside a graph was shared with, as Drive
shares a file with someone outside the domain (#238). The token names no membership here, so the
server finds the workspace by the path's alias and admits the caller only if they hold a grant in it;
they see the graphs shared with them and nothing else — no connection, no conversation, no Ask. A
grant to someone the workspace has never seen as a member is a guest's, and only reader. The
workspace's `outside_collaborators` setting refuses new ones; `GET /v1/grants?external=true` lists
them for an owner and `DELETE /v1/grants/{sub}` removes one from every graph.

## Ownership

Every connection and graph has an **owner**, kept apart from its provenance:
`created_by` says who made it and never changes; `owner` says whose it is and is what permissions
read. The owner is a person's `sub` or the principal **`workspace`**. What the bootstrap declares
(the seeded connections, the sink) is owned by `workspace`: every member uses and
operates it, only an owner manages it. Views answer `owner: { id, name }`.

## The matrix

| Object | read | use | operate | manage | create |
|---|---|---|---|---|---|
| Source connection (data, vocabulary) | member | member (in a graph, list files, vend a read) | member (Test) | owner of it, workspace owner | member |
| Sink / workspace storage | member | through its graphs only | workspace owner (Test) | workspace owner | workspace owner |
| Graph | reader | reader (vend a completed output) | writer (run, run again); stop: runner, writer | writer | member, while `members_create_graphs`; workspace owner |
| Rules, dashboard | the graph's read | — | — | the graph's manage | — |
| The assistant's conversation | member | — | — | owner of it, workspace owner (save it; once a graph is built from it, nobody) | member |
| Ask | member | — | — | — | — |

The server holds it in one function, `Caller::may` (`server/src/authentication/permission.rs`);
handlers call `caller.ensure(Action::…, &object)`, and only that: graph routes load with the
module's own lookup (`graphs::any`) and ask `caller.ensure` as connections do — the
graph-only `graphs::permitted`, which loaded and ensured in one call, is gone. *What would reverse
it:* a fourth kind of object whose every route loads-then-ensures — then one generic
`permitted<T: Securable>` serves all of them, not a graph-only one. A route still states the least
role it admits (`Anyone` — a member or a guest —, `Member`, `Owner` extractors, and the OpenAPI
`security` that `authorization.rs` checks): that is the floor; the object decides the rest.

`ensure` answers an `Authorized<T>`, the proof that the caller may: a persistence function that
changes an object takes one, so a write that skipped the check does not compile.

Testing records who asked on the report (`validation.by`) and never as the object's `updated_by`.

## The wire and the web

Views carry `can: { use, operate, manage }` — worked out per caller, drawn by the web, never
re-derived. `can_modify` is gone; graphs keep `can_stop`. `can.transfer` and `grants` leave the views
with phase B.

Graphs also carry `access`, the caller's GraphAccess. The web hides what the caller's *role* can
never do and shows what the *object* denies them disabled, with the reason
(`web/src/lib/permissions.ts`, `components/blocked.tsx`), as the graph header always did. So a
member's Connections menu offers Test on a seeded connection, and Delete disabled: "The workspace owns
this connection: only a workspace owner can change it"; and Run on a graph they only read is disabled
with who may.

## Decisions

1. **A member reads every graph by default, and runs only what they write** (2026-12-30, Ángel): the
   workspace's `default_graph_access` is reader. An owner who wants the old "every editor runs
   everything" sets it to writer.
2. **There is no storage credential to grant.** A connection is a name and a URL and keasy holds no
   key ([cleanup](cleanup.md#storage-credentials-are-the-storage-services)): what storage any
   connection may reach is the deployment's declared locations, held by the platform's storage
   service, as Unity Catalog's external locations hold their storage credential. Within them, the
   matrix above is the whole of who may.
3. **Guests are read-only, and only on what was shared** (#238): an outside collaborator never writes,
   whatever the grant says, and an owner can refuse them all (`outside_collaborators`).
4. **Two roles**: member ⊂ owner. A third — a read-only member — is the default access set to reader
   for everyone, which it already is.
5. **Folders carry no permissions yet.**
6. **When someone leaves, nothing is stranded**: an owner writes everything, so what a departed
   person owned is an owner's to change or delete. What they created still says they did.

## The schema

The schema is Postgres's, with migrations ([multitenancy](multitenancy.md)): `server/migrations/`,
applied by `keasy-server migrate` before a release's servers start. The rule that preceded it — no
migrations, a schema change being the data volume deleted — went with SQLite: one database now holds
every workspace, and dropping it is not an upgrade.
