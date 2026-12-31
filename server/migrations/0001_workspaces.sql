-- keasy's schema on Postgres: one database for every workspace, each row with its workspace and
-- Row-Level Security under it (docs/design/multitenancy.md). Applied by `keasy-server migrate` as
-- keasy_migrator, who owns every table; the server queries as keasy_app, who owns none and does not
-- bypass RLS, so FORCE ROW LEVEL SECURITY binds it on every table here.
--
-- Two settings carry who a transaction is for, set once per transaction with SET LOCAL
-- (src/database.rs, `Tx`): `app.workspace_id` and `app.sub`. A policy compares a row with them; a
-- transaction that set neither sees no row and writes none.
--
-- Who wrote a row is kept twice: `*_by` is the Keycloak `sub`, what authorization compares;
-- `*_by_name` is what they were called when they wrote it, for people to read. Timestamps are
-- RFC 3339 text in UTC (`domain::now_iso8601`), which sorts as it reads.

-- The workspace in a transaction: NULL when none is set, never an error, so a policy refuses rather
-- than throws.
CREATE FUNCTION app_workspace() RETURNS uuid
    LANGUAGE sql STABLE
    AS $$ SELECT NULLIF(current_setting('app.workspace_id', true), '')::uuid $$;

CREATE FUNCTION app_sub() RETURNS text
    LANGUAGE sql STABLE
    AS $$ SELECT NULLIF(current_setting('app.sub', true), '') $$;

-- One row per Keycloak organization, created the first time a member's token names it
-- (`provision_workspace`): Keycloak is the registry, and creating the organization there is all
-- that adding a workspace takes. `id` is the organization's id in Keycloak.
CREATE TABLE workspaces (
    id                     uuid PRIMARY KEY,
    alias                  text NOT NULL UNIQUE CHECK (alias ~ '^[a-z0-9-]+$'),
    created_at             text NOT NULL,
    -- What a Member holds on a graph nobody shared with them (#225): decided Reader.
    default_graph_access   text NOT NULL DEFAULT 'reader'
        CHECK (default_graph_access IN ('none', 'reader', 'writer')),
    -- Whether a Member who is not an Owner creates graphs (#232).
    members_create_graphs  boolean NOT NULL DEFAULT true,
    -- Whether a graph may be shared read-only with someone outside the workspace (#227, #238).
    outside_collaborators  boolean NOT NULL DEFAULT true,
    -- Whether a Member may bring their own AI key (D6).
    personal_ai            boolean NOT NULL DEFAULT false,
    updated_by             text,
    updated_by_name        text,
    updated_at             text
);

-- The people a workspace's tokens have named, members and guests alike, as their token last named
-- them: who a grant names, by name, and whether they are a member. Kept fresh by every request
-- (`authentication::middleware`), and the reconciler of #231 is what will notice someone left.
CREATE TABLE people (
    workspace_id    uuid NOT NULL DEFAULT app_workspace() REFERENCES workspaces (id) ON DELETE CASCADE,
    sub             text NOT NULL,
    name            text NOT NULL,
    -- 'owner' or 'member' as the last token said, or NULL for someone outside the workspace.
    role            text CHECK (role IN ('owner', 'member')),
    seen_at         text NOT NULL,
    PRIMARY KEY (workspace_id, sub)
);

-- A connection is a location and nothing that opens it: every credential is vended by the
-- platform's storage service, for one request.
CREATE TABLE connections (
    workspace_id    uuid NOT NULL DEFAULT app_workspace() REFERENCES workspaces (id) ON DELETE CASCADE,
    name            text NOT NULL,
    target          jsonb NOT NULL CHECK (jsonb_typeof(target) = 'object'),
    direction       text GENERATED ALWAYS AS (target ->> 'direction') STORED,
    -- Who owns it: a `sub`, or 'workspace' for what the workspace declares. What permissions read;
    -- who created it is kept apart, and never changes.
    owner           text NOT NULL,
    owner_name      text NOT NULL,
    created_by      text NOT NULL,
    created_by_name text NOT NULL,
    created_at      text NOT NULL,
    updated_by      text,
    updated_by_name text,
    updated_at      text,
    validation      jsonb,
    PRIMARY KEY (workspace_id, name)
);
-- Exactly one write sink per workspace.
CREATE UNIQUE INDEX connections_one_sink ON connections (workspace_id) WHERE direction = 'sink';

-- The assistant's conversation a graph was built from: its messages as the web stores them —
-- structure only, never a row of anyone's data — opaque to keasy, read and replaced whole.
CREATE TABLE conversations (
    workspace_id    uuid NOT NULL DEFAULT app_workspace() REFERENCES workspaces (id) ON DELETE CASCADE,
    id              text NOT NULL,
    messages        jsonb NOT NULL CHECK (jsonb_typeof(messages) = 'array'),
    owner           text NOT NULL,
    owner_name      text NOT NULL,
    created_by      text NOT NULL,
    created_by_name text NOT NULL,
    created_at      text NOT NULL,
    updated_by      text,
    updated_by_name text,
    updated_at      text,
    PRIMARY KEY (workspace_id, id)
);

CREATE TABLE graphs (
    workspace_id    uuid NOT NULL DEFAULT app_workspace() REFERENCES workspaces (id) ON DELETE CASCADE,
    id              text NOT NULL,
    name            text,
    status          text NOT NULL DEFAULT 'draft',
    created_at      text NOT NULL,
    started_at      text,
    completed_at    text,
    -- The run's lease: taken by run and renewed by its runner; a running graph whose lease has
    -- lapsed is swept to failed.
    heartbeat_at    text,
    -- Who runs the graph, or ran it last: the only one whose reports count.
    runner          text CHECK (status <> 'running' OR runner IS NOT NULL),
    runner_name     text CHECK ((runner IS NULL) = (runner_name IS NULL)),
    cancel_requested boolean NOT NULL DEFAULT false,
    problem         jsonb,
    owner           text NOT NULL,
    owner_name      text NOT NULL,
    created_by      text NOT NULL,
    created_by_name text NOT NULL,
    sink_connection text NOT NULL,
    folder          text CHECK (status = 'draft' OR folder IS NOT NULL),
    script          text,
    -- What an imported graph imports (`GraphImport`): its RDF files and the names given its types.
    -- A graph has this or a script.
    import          jsonb,
    -- The shape documents a program's graph keeps beside it (`Graph::documents`: the reference the
    -- program writes → the document's text), opaque to keasy.
    documents       jsonb CHECK (documents IS NULL OR jsonb_typeof(documents) = 'object'),
    -- The conversation it was built from; a graph outlives it.
    conversation    text,
    PRIMARY KEY (workspace_id, id),
    FOREIGN KEY (workspace_id, sink_connection) REFERENCES connections (workspace_id, name)
        ON UPDATE CASCADE ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, conversation) REFERENCES conversations (workspace_id, id)
        ON DELETE SET NULL (conversation)
);
-- A folder holds one graph's output: drafts may share one, nothing else does.
CREATE UNIQUE INDEX graphs_one_folder ON graphs (workspace_id, sink_connection, folder)
    WHERE status <> 'draft';

-- Who holds a role on one graph beyond what the workspace gives them (#224): Writer ⊃ Reader. A
-- Member's grant raises them over the workspace's default access; a guest's is all they hold, and
-- only ever Reader. Membership is the token's, so that half is the server's (`Caller::may` caps a
-- guest at Reader whatever is stored, and a Writer grant to someone known to be outside is refused).
CREATE TABLE graph_grants (
    workspace_id    uuid NOT NULL DEFAULT app_workspace() REFERENCES workspaces (id) ON DELETE CASCADE,
    graph_id        text NOT NULL,
    sub             text NOT NULL,
    role            text NOT NULL CHECK (role IN ('reader', 'writer')),
    granted_by      text NOT NULL,
    granted_by_name text NOT NULL,
    granted_at      text NOT NULL,
    PRIMARY KEY (workspace_id, graph_id, sub),
    FOREIGN KEY (workspace_id, graph_id) REFERENCES graphs (workspace_id, id) ON DELETE CASCADE,
    FOREIGN KEY (workspace_id, sub) REFERENCES people (workspace_id, sub)
);

-- A graph's saved dashboard: opaque to keasy, gone with the graph.
CREATE TABLE dashboards (
    workspace_id    uuid NOT NULL DEFAULT app_workspace() REFERENCES workspaces (id) ON DELETE CASCADE,
    graph_id        text NOT NULL,
    spec            jsonb NOT NULL CHECK (jsonb_typeof(spec) = 'object'),
    created_by      text NOT NULL,
    created_by_name text NOT NULL,
    created_at      text NOT NULL,
    updated_by      text,
    updated_by_name text,
    updated_at      text,
    PRIMARY KEY (workspace_id, graph_id),
    FOREIGN KEY (workspace_id, graph_id) REFERENCES graphs (workspace_id, id) ON DELETE CASCADE
);

-- A graph's rules: one SHACL shapes graph, Turtle, and the name of the file it was dropped as,
-- opaque to keasy (rudof reads it in the browser), gone with the graph.
CREATE TABLE rules (
    workspace_id    uuid NOT NULL DEFAULT app_workspace() REFERENCES workspaces (id) ON DELETE CASCADE,
    graph_id        text NOT NULL,
    name            text NOT NULL,
    shapes          text NOT NULL,
    created_by      text NOT NULL,
    created_by_name text NOT NULL,
    created_at      text NOT NULL,
    updated_by      text,
    updated_by_name text,
    updated_at      text,
    PRIMARY KEY (workspace_id, graph_id),
    FOREIGN KEY (workspace_id, graph_id) REFERENCES graphs (workspace_id, id) ON DELETE CASCADE
);

-- The OpenAI-compatible endpoints the workspace's Ask and assistant call, set by an Owner, each with
-- the models it offers. The key is sealed (AES-256-GCM, AAD = 'ai-connection:' || id); NULL for an
-- endpoint that takes none, such as a local Ollama.
CREATE TABLE ai_connections (
    workspace_id    uuid NOT NULL DEFAULT app_workspace() REFERENCES workspaces (id) ON DELETE CASCADE,
    id              text NOT NULL,
    name            text NOT NULL,
    base_url        text NOT NULL,
    api_key         bytea,
    models          jsonb NOT NULL CHECK (jsonb_typeof(models) = 'array'),
    updated_by      text NOT NULL,
    updated_by_name text NOT NULL,
    updated_at      text NOT NULL,
    PRIMARY KEY (workspace_id, id)
);

-- How much of the data a model reads of each query it runs: its first rows, at most this many,
-- whichever model. One row per workspace, or none for the default (100).
CREATE TABLE ai_shared (
    workspace_id    uuid PRIMARY KEY DEFAULT app_workspace() REFERENCES workspaces (id) ON DELETE CASCADE,
    query_rows      integer NOT NULL CHECK (query_rows BETWEEN 1 AND 1000)
);

-- ── Row-Level Security ───────────────────────────────────────────────────────────────────────────
-- Every table: its rows are the transaction's workspace's, and nothing else is seen or written.
-- `rls_test` (src/database.rs) fails on a table that has no such policy.

ALTER TABLE workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspaces FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace ON workspaces
    USING (id = app_workspace()) WITH CHECK (id = app_workspace());
-- The two SECURITY DEFINER functions below run as keasy_migrator, whom FORCE binds too: they look
-- a workspace up before any is set, which is their whole point. This policy is keasy_migrator's
-- alone; keasy_app, the server's login, is held to the one above.
CREATE POLICY registry ON workspaces TO keasy_migrator USING (true) WITH CHECK (true);

DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['people', 'connections', 'conversations', 'graphs', 'graph_grants',
                             'dashboards', 'rules', 'ai_connections', 'ai_shared']
    LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('CREATE POLICY workspace ON %I USING (workspace_id = app_workspace())
                        WITH CHECK (workspace_id = app_workspace())', t);
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO keasy_app', t);
    END LOOP;
END $$;

-- The server reads and changes its workspace's settings; it creates a workspace only through
-- `provision_workspace`, and never deletes one.
GRANT SELECT, UPDATE ON workspaces TO keasy_app;

-- A workspace by its alias, before any is set: how a request that names `acme` learns acme's id,
-- for a guest whose token does not name the organization (#238). SECURITY DEFINER reads past RLS,
-- and returns the id alone.
CREATE FUNCTION workspace_of(wanted text) RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
    AS $$ SELECT id FROM workspaces WHERE alias = wanted $$;

-- The workspace of a member's token, created the first time it is named: just-in-time
-- provisioning, Keycloak being the registry. An alias Keycloak gave another id (an organization
-- deleted and created again) moves to the new id; the old workspace's rows stay under the old one.
CREATE FUNCTION provision_workspace(wanted_id uuid, wanted_alias text, at text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
    AS $$
DECLARE created boolean;
BEGIN
    IF EXISTS (SELECT 1 FROM workspaces WHERE id = wanted_id AND alias = wanted_alias) THEN
        RETURN false;
    END IF;
    created := NOT EXISTS (SELECT 1 FROM workspaces WHERE id = wanted_id);
    UPDATE workspaces SET alias = 'retired-' || id::text WHERE alias = wanted_alias AND id <> wanted_id;
    INSERT INTO workspaces (id, alias, created_at) VALUES (wanted_id, wanted_alias, at)
        ON CONFLICT (id) DO UPDATE SET alias = excluded.alias;
    RETURN created;
END $$;

REVOKE ALL ON FUNCTION workspace_of(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION provision_workspace(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION workspace_of(text) TO keasy_app;
GRANT EXECUTE ON FUNCTION provision_workspace(uuid, text, text) TO keasy_app;
GRANT EXECUTE ON FUNCTION app_workspace() TO keasy_app;
GRANT EXECUTE ON FUNCTION app_sub() TO keasy_app;

-- The server refuses to start on a database missing a migration it was built with
-- (`Database::connect`), so it reads sqlx's ledger, which sqlx creates before it
-- applies the first migration. Read only: migrating is `keasy_migrator`'s.
GRANT SELECT ON _sqlx_migrations TO keasy_app;
