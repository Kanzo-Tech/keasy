# Transit, the server's policy and its role (kanzo-ui services/secrets/access/main.tf), applied as
# the `provision` workload after every install and upgrade. Idempotent: the mount is enabled once,
# the policy and the role are written again, so a change converges.
set -eu
i=0
until bao status >/dev/null 2>&1; do
  i=$((i + 1))
  [ "$i" -lt 120 ] || { echo "provision: OpenBao at $BAO_ADDR is not up and unsealed"; exit 1; }
  sleep 1
done
BAO_TOKEN=$(bao write -field=token auth/workload/login role=provision jwt=@/var/run/secrets/openbao/token)
export BAO_TOKEN
bao secrets list -format=json | grep -q '"transit/"' ||
  bao secrets enable -path=transit -description="One key per workspace (ws-<id>) and per person (user-<sub>)." transit
bao policy write server - <<'POLICY'
path "transit/encrypt/ws-*"   { capabilities = ["create", "update"] }
path "transit/decrypt/ws-*"   { capabilities = ["update"] }
path "transit/encrypt/user-*" { capabilities = ["create", "update"] }
path "transit/decrypt/user-*" { capabilities = ["update"] }
path "transit/keys/ws-*"      { capabilities = ["update", "delete"] }
path "transit/keys/user-*"    { capabilities = ["update", "delete"] }
POLICY
bao write auth/workload/role/server role_type=jwt user_claim=sub bound_audiences=openbao \
  bound_subject="$SERVER_SUBJECT" token_policies=server token_ttl=3600
