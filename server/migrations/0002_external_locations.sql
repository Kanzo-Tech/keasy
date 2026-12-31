-- Storage on Unity Catalog's model, its names kept. A storage credential is a cloud identity the
-- workspace created for keasy to act as, with no path and no key. An external location is a path
-- and the credential that reaches it, with READ FILES and WRITE FILES granted on it. The managed
-- storage is the location, and the path within it, where keasy writes graphs.
--
-- They replace `connections`: a source becomes an external location, the sink the managed
-- storage, `uploads` WRITE FILES. Nothing is converted. Postgres starts empty, and the rows a
-- workspace starts with come from bootstrap, so a database that already holds graphs or
-- connections is dropped and seeded again, not migrated.
--
-- What would reverse it: keasy reading databases as well as files. That adds a `connections` table
-- for them beside `external_locations`, as Databricks has, and touches no credential.

ALTER TABLE graphs DROP CONSTRAINT graphs_workspace_id_sink_connection_fkey;
DROP INDEX graphs_one_folder;
DROP TABLE connections;

CREATE TABLE storage_credentials (
    workspace_id    uuid NOT NULL DEFAULT app_workspace() REFERENCES workspaces (id) ON DELETE CASCADE,
    name            text NOT NULL,
    -- `domain::Identity`: exactly one of `{ "aws": … }`, `{ "azure": … }`, `{ "gcp": … }`.
    identity        jsonb NOT NULL CHECK (jsonb_typeof(identity) = 'object'),
    cloud           text GENERATED ALWAYS AS (
                        CASE WHEN identity ? 'aws' THEN 'aws'
                             WHEN identity ? 'azure' THEN 'azure'
                             WHEN identity ? 'gcp' THEN 'gcp' END) STORED
                    CHECK (cloud IS NOT NULL),
    -- An AWS role's confused-deputy guard, which keasy generates and a request never sets: kept
    -- beside the identity, since the identity is what a request may write.
    external_id     text CHECK ((identity ? 'aws') = (external_id IS NOT NULL)),
    comment         text,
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

CREATE TABLE external_locations (
    workspace_id    uuid NOT NULL DEFAULT app_workspace() REFERENCES workspaces (id) ON DELETE CASCADE,
    name            text NOT NULL,
    -- Canonical (`domain::StorageLocation`): one scheme per store, a trailing `/`.
    url             text NOT NULL,
    credential      text NOT NULL,
    -- Unity Catalog's read-only location: WRITE FILES is refused on it, even to an Owner.
    read_only       boolean NOT NULL DEFAULT false,
    comment         text,
    owner           text NOT NULL,
    owner_name      text NOT NULL,
    created_by      text NOT NULL,
    created_by_name text NOT NULL,
    created_at      text NOT NULL,
    updated_by      text,
    updated_by_name text,
    updated_at      text,
    validation      jsonb,
    PRIMARY KEY (workspace_id, name),
    FOREIGN KEY (workspace_id, credential) REFERENCES storage_credentials (workspace_id, name)
        ON UPDATE CASCADE ON DELETE RESTRICT
);

-- Who holds READ FILES or WRITE FILES on a location beyond an Owner, who holds both implicitly and
-- is never a row: the workspace's Members as a group, or one person.
CREATE TABLE external_location_grants (
    workspace_id    uuid NOT NULL DEFAULT app_workspace() REFERENCES workspaces (id) ON DELETE CASCADE,
    location        text NOT NULL,
    principal_kind  text NOT NULL CHECK (principal_kind IN ('members', 'person')),
    principal_sub   text CHECK ((principal_kind = 'members') = (principal_sub IS NULL)),
    privilege       text NOT NULL CHECK (privilege IN ('read_files', 'write_files')),
    granted_by      text NOT NULL,
    granted_by_name text NOT NULL,
    granted_at      text NOT NULL,
    UNIQUE NULLS NOT DISTINCT (workspace_id, location, principal_kind, principal_sub, privilege),
    FOREIGN KEY (workspace_id, location) REFERENCES external_locations (workspace_id, name)
        ON UPDATE CASCADE ON DELETE CASCADE,
    FOREIGN KEY (workspace_id, principal_sub) REFERENCES people (workspace_id, sub)
);

-- The managed storage: Unity Catalog's managed location of a catalog, with the workspace as the
-- catalog. A read-write external location and a path within it, '' for its root.
ALTER TABLE workspaces
    ADD COLUMN managed_location text,
    ADD COLUMN managed_path     text NOT NULL DEFAULT '',
    ADD FOREIGN KEY (id, managed_location) REFERENCES external_locations (workspace_id, name)
        ON UPDATE CASCADE;

-- A graph writes under the managed storage as it was when the graph was created: the location, and
-- the path within it its folder lies under. Moving the managed storage later moves no output.
ALTER TABLE graphs RENAME COLUMN sink_connection TO location;
ALTER TABLE graphs ADD COLUMN path text NOT NULL DEFAULT '';
ALTER TABLE graphs ADD FOREIGN KEY (workspace_id, location)
    REFERENCES external_locations (workspace_id, name) ON UPDATE CASCADE ON DELETE RESTRICT;
-- A folder holds one graph's output: drafts may share one, nothing else does.
CREATE UNIQUE INDEX graphs_one_folder ON graphs (workspace_id, location, path, folder)
    WHERE status <> 'draft';

DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['storage_credentials', 'external_locations', 'external_location_grants']
    LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('CREATE POLICY workspace ON %I USING (workspace_id = app_workspace())
                        WITH CHECK (workspace_id = app_workspace())', t);
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO keasy_app', t);
    END LOOP;
END $$;
