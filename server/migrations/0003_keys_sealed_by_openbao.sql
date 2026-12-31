-- An AI connection's key is sealed by the platform's secrets service (OpenBao Transit, under the
-- workspace's key `ws-<id>`), and the row keeps the ciphertext it answers: `vault:v<n>:…`, text.
-- It replaces the server's own AES-GCM seal (KEASY_SECRET_KEY), whose bytes no Transit key opens,
-- so a key sealed the old way is dropped and an owner enters it again. Not additive, against the rule
-- in docs/design/multitenancy.md: no release has shipped 0001 (no tag contains it), so no running
-- server reads this column the old way.
--
-- Numbered 0003 so that 0002 stays the storage work's (external locations), which lands apart.
ALTER TABLE ai_connections DROP COLUMN api_key;
ALTER TABLE ai_connections ADD COLUMN api_key text
    CONSTRAINT ai_connections_api_key_sealed CHECK (api_key LIKE 'vault:v%:%');
