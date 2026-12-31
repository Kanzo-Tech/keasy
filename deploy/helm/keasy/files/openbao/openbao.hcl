# OpenBao as the platform runs it: the keys that encrypt an application's secrets, never the
# secrets. Its storage is the `openbao` database on the platform's Postgres (Keycloak's), and every
# value of the deployment's comes from the environment. The seal is not here: it is the deployment's
# choice — a cloud KMS, or compose.yaml's static key — in a file of its own beside this one.
#
# What lives in OpenBao is decided in two places, and the split is forced. `initialize` runs once,
# on the first start of an empty storage, with a root token that is revoked when it finishes, so it
# makes only what the rest needs in order to authenticate: the `workload` mount and the `provision`
# identity. Everything else — Transit, the application server's role and its
# policy — is Terraform in access/, applied on every `up` as `provision`, so a change converges on a
# deployment that already exists. No root token survives initialization, and none is ever stored.
# What would reverse it: an OpenBao that applies `initialize` again on a change (it re-runs only on
# empty storage today); then access/ folds in here.

ui            = false
disable_mlock = true

# Plain HTTP on the platform's own network, as the storage service is: only the application's
# server reaches it, and the edge in front of the platform terminates TLS.
listener "tcp" {
  address     = "0.0.0.0:8200"
  tls_disable = true
}

# The connection comes from BAO_PG_CONNECTION_URL (compose.yaml), so no password is in this file.
# OpenBao creates its two tables on first start.
storage "postgresql" {
  max_connect_retries = 0
}

# Every decrypt is recorded, with the identity that asked: what a key in the server's environment
# could never say. To stdout, where the deployment's log collection already reads. Declared here, not
# in `initialize`: OpenBao refuses to create an audit device through its API, and a declared one is
# reconciled on every start.
audit "file" "stdout" {
  options {
    file_path = "stdout"
  }
}

initialize "workload" {
  # A workload proves who it is with a token its platform issued: a Kubernetes service account's,
  # projected with `aud: openbao`. OpenBao trusts the issuer by OIDC discovery and holds no secret
  # of any workload's.
  request "mount" {
    operation = "update"
    path      = "sys/auth/workload"
    data      = { type = "jwt" }
  }
  request "issuer" {
    operation = "update"
    path      = "auth/workload/config"
    data = {
      oidc_discovery_url = { eval_source = "env", eval_type = "string", env_var = "SECRETS_ISSUER", require_present = true }
      bound_issuer       = { eval_source = "env", eval_type = "string", env_var = "SECRETS_ISSUER", require_present = true }
    }
  }

  # `provision` is what applies access/: it manages Transit, policies and the mount's roles, and
  # decrypts nothing.
  request "provision-policy" {
    operation = "update"
    path      = "sys/policies/acl/provision"
    data = {
      policy = <<-POLICY
        path "sys/mounts"                 { capabilities = ["read"] }
        path "sys/mounts/transit"         { capabilities = ["create", "read", "update", "delete"] }
        path "sys/mounts/transit/tune"    { capabilities = ["read", "update"] }
        path "sys/policies/acl/server"    { capabilities = ["create", "read", "update", "delete"] }
        path "sys/auth"                   { capabilities = ["read"] }
        path "auth/workload/role/server"  { capabilities = ["create", "read", "update", "delete"] }
        path "auth/token/lookup-self"     { capabilities = ["read"] }
      POLICY
    }
  }
  request "provision-role" {
    operation = "update"
    path      = "auth/workload/role/provision"
    data = {
      role_type       = "jwt"
      user_claim      = "sub"
      bound_audiences = ["openbao"]
      bound_subject   = { eval_source = "env", eval_type = "string", env_var = "SECRETS_PROVISION_SUBJECT", require_present = true }
      token_policies  = ["provision"]
      token_ttl       = "15m"
    }
  }
}
