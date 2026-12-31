# Multitenancy

Status: implemented. One server and one Postgres database serve every organization; each row carries
its workspace, and Row-Level Security keeps a transaction to one (#233, #234, #235).

## References

- **PostgreSQL Row-Level Security** ([docs](https://www.postgresql.org/docs/current/ddl-rowsecurity.html)):
  a policy per table compares each row with the transaction's settings; `FORCE` binds the table's
  owner too. This is keasy's *isolation*: a query that forgot its `WHERE workspace_id` still sees
  only its workspace's rows.
- **AWS SaaS Lens, pool model** ([tenant isolation](https://docs.aws.amazon.com/wellarchitected/latest/saas-lens/pool-isolation.html))
  and **Citus/Crunchy's multi-tenant guidance**: a shared schema with a tenant column, the tenant set
  per transaction (`SET LOCAL`), the application's role unable to bypass RLS. Considered and not
  taken: a database or a schema per organization (a migration per tenant, a pool per tenant, and
  provisioning outside the request), and a server per organization, which is what this replaced.
- **Keycloak Organizations**: the organization is the tenant, and its `id` in the token
  (`organization[alias].id`) is the workspace's id.

## The request

1. The web forwards `/api/v1/...` to `KEASY_API_URL` with the organization's alias in place of
   `{tenant}`: `http://server:8080/acme/v1/graphs`. The server strips that first segment before
   routing (`authentication::middleware::address`); a path without one is answered as no workspace
   (`workspace/unaddressed`, 404) except the probes.
2. The **token** is the authority, not the path. A token whose `organization` names the alias with a
   role of keasy's admits a member or an owner, and its organization `id` is the workspace. A token
   that does not is admitted only as a **guest**: the workspace is found by alias
   (`workspace_of`), and the caller needs a grant in it ([permissions](permissions.md#guests)).
3. Every handler opens one transaction for the caller (`Caller::begin`), which sets
   `app.workspace_id` and `app.sub` with `set_config(…, true)` — `SET LOCAL`, gone at commit or
   rollback, so a pooled connection never carries the last request's workspace.

## Provisioning

A workspace is created the first time a member's token names its organization:
`provision_workspace(id, alias)`, a `SECURITY DEFINER` function, inserts it (and moves an alias
Keycloak gave a new id — an organization deleted and created again — off the old workspace, whose rows
stay under the old id). Keycloak is the registry: there is nothing to declare in keasy, the chart or
compose for a new organization. A new workspace gets the bootstrap's connections
(`KEASY_BOOTSTRAP_FILE`) and the default settings: members read every graph, members create graphs,
outside collaborators allowed, no personal AI.

## The database

| Role | What it is |
|---|---|
| `keasy_migrator` | owns the database and every table; `keasy-server migrate` connects as it |
| `keasy_app` | the server's login: `NOBYPASSRLS`, owns nothing, `SELECT/INSERT/UPDATE/DELETE` on the tables, `SELECT, UPDATE` on `workspaces` and no insert there but through `provision_workspace` |

Every table has `workspace_id uuid NOT NULL DEFAULT app_workspace() REFERENCES workspaces ON DELETE
CASCADE`, RLS enabled and forced, and one policy, `workspace_id = app_workspace()`.
`every_table_is_isolated_by_workspace` (`server/src/database.rs`) fails on a table without one. The
two `SECURITY DEFINER` functions are the only way across workspaces, and they return an id and a
boolean.

An operator creates the two roles and the database once (development's `server-db` in
`compose.override.yaml` is the script):

```sql
CREATE ROLE keasy_migrator LOGIN PASSWORD '…';
CREATE ROLE keasy_app LOGIN PASSWORD '…' NOBYPASSRLS CONNECTION LIMIT 40;
ALTER ROLE keasy_app SET statement_timeout = '30s';
CREATE DATABASE keasy OWNER keasy_migrator;
REVOKE CONNECT ON DATABASE keasy FROM PUBLIC;
GRANT CONNECT ON DATABASE keasy TO keasy_app;
```

It lives on the platform's Postgres server (Keycloak's) as a database of its own: one server to back
up and run, and nothing of Keycloak's is reachable from `keasy_app`.

## Secrets

The database holds no key it can open. An AI connection's key is sealed by the platform's secrets
service — kanzo-ui `services/secrets`, OpenBao Transit — under the workspace's own key `ws-<id>`, and
`ai_connections.api_key` keeps the ciphertext it answers (`vault:v<n>:…`, a `CHECK` refuses anything
else). A member's own connection (`personal_ai_connections`, `/v1/me/ai/connections`, while the
Owner turns `personal_ai` on) is sealed under the person's key `user-<sub>` instead, and its row is
seen by that person alone. The server opens it for each call to the model and keeps it nowhere
(`server/src/secrets.rs`).
It logs in with its workload token — a file read again at each login: the compose volume's
`server.jwt`, a Kubernetes service account's token projected for audience `openbao` — at
`KEASY_SECRETS_URL`. Without the service, storing a key and calling a model that takes one answer
`secrets/unavailable` (503), and nothing else waits. Erasing a workspace's key in OpenBao makes every
key it sealed unreadable at once: that is how a workspace is shredded.

## Migrations

`server/migrations/*.sql`, embedded at build time and applied by `keasy-server migrate` — compose's
`server-migrate`, the chart's init container — before a release's server starts; sqlx takes an
advisory lock, so several pods migrate once. A server refuses a database missing a migration it was
built with, and accepts one migrated further: while an update rolls, two releases share the database,
so a migration is additive until the release before it is gone.

## Tests

The tests run against a real Postgres (`KEASY_TEST_DATABASE_URL`, a superuser's URL; CI's is a
service container): each makes a database, migrates it as `keasy_migrator` and opens it as
`keasy_app`, so a test meets RLS exactly as the server does (`database::scratch`). The API tests
address `/acme/...` with tokens whose organization ids are fixed UUIDs, and a second organization,
globex, to prove a token of one never reads the other.

## What would reverse it

An organization whose data must not share a database with another's — a regulated customer, or one
big enough to need its own Postgres. Then the pool model gains a second database for that tenant,
picked by workspace id before the transaction opens; the schema, the policies and the request stay
as they are.
