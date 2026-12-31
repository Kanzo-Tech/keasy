-- A person's own AI connections: the same as the workspace's (`ai_connections`), and seen by
-- nobody but that person. The key is sealed by the secrets service under the person's Transit key,
-- `user-<sub>`, not the workspace's. Ask and the assistant prefer them while the workspace's
-- `personal_ai` is on.
--
-- Kept per workspace, not per person across every workspace: the Owner of each workspace decides
-- whether personal models run there, and every table stays under the one isolation rule
-- (`workspace_id = app_workspace()`), narrowed here to the person. What would reverse it: a
-- person's settings that follow them to any workspace (#237); then this table loses
-- `workspace_id` and its policy keeps `sub = app_sub()` alone.

CREATE TABLE personal_ai_connections (
    workspace_id    uuid NOT NULL DEFAULT app_workspace() REFERENCES workspaces (id) ON DELETE CASCADE,
    sub             text NOT NULL DEFAULT app_sub(),
    id              text NOT NULL,
    name            text NOT NULL,
    base_url        text NOT NULL,
    api_key         text CONSTRAINT personal_ai_connections_api_key_sealed CHECK (api_key LIKE 'vault:v%:%'),
    models          jsonb NOT NULL CHECK (jsonb_typeof(models) = 'array'),
    updated_by      text NOT NULL,
    updated_by_name text NOT NULL,
    updated_at      text NOT NULL,
    PRIMARY KEY (workspace_id, sub, id)
);

ALTER TABLE personal_ai_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE personal_ai_connections FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace ON personal_ai_connections
    USING (workspace_id = app_workspace() AND sub = app_sub())
    WITH CHECK (workspace_id = app_workspace() AND sub = app_sub());
GRANT SELECT, INSERT, UPDATE, DELETE ON personal_ai_connections TO keasy_app;
