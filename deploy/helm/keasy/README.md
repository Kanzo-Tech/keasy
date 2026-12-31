# keasy

keasy on Kubernetes: the one web and the one server that serve every organization, and the edge in front of them (oauth2-proxy). Keycloak, the realm declarations, the Postgres database and the session store are the platform's and are not deployed here.

![Version: 0.6.0](https://img.shields.io/badge/Version-0.6.0-informational?style=flat-square) ![AppVersion: 0.1.0](https://img.shields.io/badge/AppVersion-0.1.0-informational?style=flat-square)

Built on [orleap-common](https://gitlab.orleap.com/orleap/helm-charts): every Kubernetes object is
rendered by the library from `values.yaml`, and `templates/_helpers.tpl` adds the server, from
`server` and `database`, to those values before it does.

## What it deploys

| Component | Image | What it is |
|-----------|-------|------------|
| `web` | `ghcr.io/kanzo-tech/keasy-web` | The one web for every organization. It reads the organization from the host (`<alias>.<domain>`) and forwards `/api/v1` to the server under that alias. Stateless, scalable. |
| `auth-proxy` | `quay.io/oauth2-proxy/oauth2-proxy` | The edge (kanzo-ui's `auth-proxy`): signs the person in as keasy's client and forwards the access token to the web. Optional (`authProxy.enabled`). |
| `server` | `ghcr.io/kanzo-tech/keasy-server` | The one server for every organization: it reads the workspace from the path's first segment and creates it the first time a member's token names its organization. Stateless: several replicas, rolling, each migrating the database in an init container first. |

Not deployed, and expected to exist:

- **Keycloak**, with the `kanzo` realm, keasy's client and every organization declared in it (kanzo-ui's `auth-realm`).
- The **Postgres database** every workspace lives in, with its two roles: `keasy_migrator`, which owns it, and `keasy_app`, which connects to it and does not bypass Row-Level Security (docs/design/multitenancy.md has the statements).
- The **Redis/Valkey** the edge keeps sessions in, if `authProxy.redisUrl` is set.
- The **object store** (S3/STS) the servers' connections point at.

## Install

```console
helm dependency build deploy/helm/keasy
helm install keasy deploy/helm/keasy -n keasy --create-namespace -f my-values.yaml
```

[`ci/orgs-values.yaml`](ci/orgs-values.yaml) is a complete example: two organizations, the edge and
an Ingress with TLS. The chart refuses to render without `domain`, `keycloak.url`,
`server.storageUrl`, the database's two URLs (or
`database.existingSecret`) and, with the edge, its secrets.

### The secrets service

Every AI model key is sealed by OpenBao (kanzo-ui's `services/secrets`) under the workspace's own key;
keasy's database keeps only the ciphertext. `openbao.enabled` runs OpenBao with keasy: make its
database and role on the platform's Postgres as you made keasy's,

```sql
CREATE ROLE openbao LOGIN PASSWORD '…' CONNECTION LIMIT 20;
CREATE DATABASE openbao OWNER openbao;
REVOKE CONNECT ON DATABASE openbao FROM PUBLIC;
```

and give `openbao.existingSecret` a Secret with `database-url` and `unseal-key`
(`openssl rand -base64 32`), and `openbao.issuer` the cluster's service-account issuer. OpenBao
initializes itself on the first start, unseals itself on every start, and a Job after every install
and upgrade gives the server its role, by the server's own service account. `openbao.url` names an
OpenBao of the deployment's instead. With neither, no key can be stored, and only a model that takes
none runs.

**Backup** is Postgres's: dump the `openbao` database with keasy's. Restoring needs `unseal-key`,
which is in neither: keep it where you keep the deployment's other root secrets. keasy's database
restored without OpenBao's holds keys nothing opens.

### Adding an organization

1. Declare it in the realm (kanzo-ui's `auth-realm`, `x-organization` with the same alias), and give
   its groups keasy's roles, `owner` and `member`.
2. Nothing in the chart, unless the Ingress lists hosts: then add its alias to `organizations` and
   `helm upgrade`. Its workspace is created the first time one of its members signs in.

### Upgrading

The server holds no state of its own, so an upgrade rolls. Each new pod applies the release's
migrations in its init container before it serves (sqlx takes a lock, so pods starting together
migrate once), and a server refuses a database that lacks a migration it was built with. A
migration is additive while two releases run side by side.

## Development

```console
helm dependency build .
helm lint --strict . -f ci/orgs-values.yaml
helm template t . -f ci/orgs-values.yaml | kubeconform -strict -summary
helm unittest .
helm-docs --chart-search-root . --sort-values-order=file
```

## Requirements

Kubernetes: `>=1.30.0-0`

| Repository | Name | Version |
|------------|------|---------|
| oci://registry.orleap.com/orleap/helm-charts/charts | orleap-common | ~0.1.0 |

## Values

| Key | Type | Default | Description |
|-----|------|---------|-------------|
| authProxy | object | `{"clientSecret":"","cookieSecret":"","enabled":true,"existingSecret":"","extraEnv":{},"redisUrl":"","scope":"openid email profile organization:* keasy-api","whitelistDomains":""}` | Edge in front of the web (oauth2-proxy, kanzo-ui's `auth-proxy`): it signs the person in as keasy's client, keeps the session and forwards the access token to the web. One proxy serves every organization. |
| authProxy.clientSecret | string | `""` | Client secret of `oidc.clientId` in Keycloak. Ignored with `existingSecret`. |
| authProxy.cookieSecret | string | `""` | Cookie secret: 16, 24 or 32 bytes (`openssl rand -base64 32 | head -c 32`). Ignored with `existingSecret`. |
| authProxy.enabled | bool | `true` | Deploy the edge. Off only when something else signs people in and forwards the token; the web never does it by itself. |
| authProxy.existingSecret | string | `""` | Secret holding `client-secret` and `cookie-secret`, managed outside the chart (sealed-secrets, external-secrets...). The two values above are then ignored. |
| authProxy.extraEnv | object | `{}` | Extra oauth2-proxy variables (`OAUTH2_PROXY_*`), merged over the chart's. |
| authProxy.redisUrl | string | `""` | Redis/Valkey sessions are kept in, e.g. `redis://valkey.auth.svc:6379`, as the platform runs it. Empty: sessions live in the cookie itself. |
| authProxy.scope | string | `"openid email profile organization:* keasy-api"` | Scopes requested: keasy's API in `aud` and every organization the person belongs to. |
| authProxy.whitelistDomains | string | `""` | Domains the edge may redirect back to after sign-in. Empty: `.<domain>`, every organization. |
| database | object | `{"existingSecret":"","migratorUrl":"","url":""}` | The Postgres database every workspace lives in, each row under its workspace and Row-Level Security under that. The database and its two roles are the operator's (docs/design/multitenancy.md); each pod's init container applies the release's migrations as keasy_migrator before the server starts as keasy_app. |
| database.existingSecret | string | `""` | A Secret managed outside the chart, with the two URLs under `url` and `migrator-url`. |
| database.migratorUrl | string | `""` | keasy_migrator's URL: the role that owns the tables. Ignored with `existingSecret`. |
| database.url | string | `""` | keasy_app's URL, `postgres://keasy_app:...@host:5432/keasy`: the role the server queries as, which owns no table and does not bypass RLS. Ignored with `existingSecret`. |
| defaultContainerOptions.image.pullPolicy | string | `"IfNotPresent"` |  |
| defaultContainerOptions.securityContext.allowPrivilegeEscalation | bool | `false` |  |
| defaultContainerOptions.securityContext.capabilities.drop[0] | string | `"ALL"` |  |
| defaultContainerOptions.securityContext.readOnlyRootFilesystem | bool | `true` |  |
| defaultPodOptions.automountServiceAccountToken | bool | `false` |  |
| defaultPodOptions.enableServiceLinks | bool | `false` |  |
| defaultPodOptions.podAntiAffinityPreset | string | `"soft"` |  |
| defaultPodOptions.securityContext.runAsNonRoot | bool | `true` |  |
| defaultPodOptions.securityContext.seccompProfile.type | string | `"RuntimeDefault"` |  |
| domain | string | `""` | Base domain. Every organization is served at `<alias>.<domain>`; the web reads the organization from that subdomain. |
| global.annotations | object | `{}` |  |
| global.imagePullSecrets | list | `[]` | Pull secrets of every pod, e.g. `[ghcr-pull]` while the images are private. |
| global.imageRegistry | string | `""` | Registry for every image, in place of each image's own. |
| global.labels | object | `{}` |  |
| global.storageClass | string | `""` | Storage class of every volume without its own. |
| ingresses.main | object | `{"annotations":{},"certManager":{},"className":"","enabled":false,"hosts":[],"tls":[]}` | The way in for every organization. With no `hosts`, the chart routes `<alias>.<domain>` of each of `organizations`, or `*.<domain>` without any, to the edge (to the web when `authProxy.enabled` is false). With `tls: [{}]` the certificate is `<fullname>-tls` and covers every host. |
| keycloak.internalUrl | string | `""` | Keycloak's origin inside the cluster, e.g. `http://keycloak.auth.svc:8080`. Keys, token redemption and logout go through it. Empty: `keycloak.url`. |
| keycloak.realm | string | `"kanzo"` | Realm keasy's client and organizations are declared in. |
| keycloak.url | string | `""` | Keycloak's origin as the browser reaches it, e.g. `https://auth.example.com`. The issuer every token names is derived from it, so it must be exactly what Keycloak's KC_HOSTNAME is. |
| members | object | `{"url":""}` | The platform's members service (kanzo-ui `services/auth/members`), which the web forwards Members, invitations and sharing to, with the person's token. The deployment runs it with `MEMBERS_APPLICATION=keasy` and `MEMBERS_MANAGER_ROLE=owner`. |
| members.url | string | `""` | Its base, without `/v1`, e.g. `http://auth-members.auth.svc:8091`. Empty: those pages answer 404. |
| oidc.clientId | string | `"keasy"` | keasy's OIDC client, declared in the realm by kanzo-ui's auth-realm. |
| openbao | object | `{"enabled":false,"existingSecret":"","image":{"registry":"docker.io","repository":"openbao/openbao","tag":"2.7.4"},"issuer":"","resources":{},"unsealKeyId":"1","url":""}` | The platform's secrets service (kanzo-ui `services/secrets`, OpenBao Transit), which seals every AI model key under the workspace's own key. The server logs in with its service account's token, projected for audience `openbao`. Neither `enabled` nor `url`: no key can be stored or used, and a model that takes none still runs. |
| openbao.enabled | bool | `false` | Run OpenBao with keasy (files/openbao/README.md). Its storage is an `openbao` database on the platform's Postgres, made by the operator like keasy's; back it up with keasy's, and keep the unseal key apart: a dump restored without OpenBao's holds ciphertext nothing opens. |
| openbao.existingSecret | string | `""` | With `enabled`: a Secret with `database-url` (`postgres://openbao:…@<host>:5432/openbao`) and `unseal-key` (32 bytes, base64: `openssl rand -base64 32`), which unseals OpenBao at every start. |
| openbao.issuer | string | `""` | With `enabled`: the cluster's service-account issuer, reachable by OIDC discovery (`kubectl get --raw /.well-known/openid-configuration`). |
| openbao.resources | object | `{}` | Requests and limits of the OpenBao container. |
| openbao.unsealKeyId | string | `"1"` | The id of the unseal key; a new one with a new id rotates it. |
| openbao.url | string | `""` | An OpenBao of the deployment's instead, e.g. `http://secrets.secrets.svc:8200`, where the deployment registers `system:serviceaccount:<namespace>:<fullname>-server` as the server's workload. |
| organizations | list | `[]` | Aliases the Ingress names a host for, `<alias>.<domain>`. Empty: one wildcard host, `*.<domain>`, which serves an organization created in Keycloak after the install too and needs a wildcard certificate. The server needs no list: a workspace is created the first time a member's token names its organization. |
| persistence.web-tmp | object | `{"advancedMounts":{"web":{"web":[{"path":"/tmp","subPath":"tmp"},{"path":"/app/web/.next/cache","subPath":"next-cache"}]}},"type":"emptyDir"}` | Scratch space of the web: Next's image cache and /tmp, on a read-only root filesystem. |
| secrets.auth-proxy.enabled | string | `"{{ and .Values.authProxy.enabled (not .Values.authProxy.existingSecret) }}"` |  |
| secrets.auth-proxy.stringData.client-secret | string | `"{{ .Values.authProxy.clientSecret }}"` |  |
| secrets.auth-proxy.stringData.cookie-secret | string | `"{{ .Values.authProxy.cookieSecret }}"` |  |
| server | object | `{"aiHosts":[],"bootstrap":{},"bootstrapInSecret":false,"branding":{},"env":{},"existingSecret":"","image":{"registry":"ghcr.io","repository":"kanzo-tech/keasy-server","tag":""},"logLevel":"info","pod":{},"replicas":2,"resources":{},"resourcesPreset":"small","storageUrl":""}` | The one server, for every organization: it reads the workspace from the path's first segment, admits the caller by the roles their token carries for that organization, and creates a workspace the first time a member's token names it. It holds no state of its own, so it runs several replicas and updates roll. |
| server.aiHosts | list | `[]` | Hosts an organization's AI models may live on, `host` or `host:port` (`KEASY_AI_HOSTS`). Empty: no model can be connected, and Ask and the Assistant are off. |
| server.bootstrap | object | `{}` | Storage credentials, external locations and the managed storage declared in every workspace the first time it is created (KEASY_BOOTSTRAP_FILE), as in infra/dev/bootstrap.json: `{credentials: [...], external_locations: [...], managed_storage: {...}}`. |
| server.branding | object | `{}` | The look: what goes under `branding:` in KEASY_BRANDING_FILE (infra/dev/branding.example.yml: logo, theme_css, families). An invalid one stops the server. |
| server.env | object | `{}` | Extra variables of the server's container (orleap-common `env` map). |
| server.existingSecret | string | `""` | A Secret managed outside the chart, holding the bootstrap file under `bootstrap.json` (with `bootstrapInSecret`). |
| server.image.tag | string | `""` | Empty: the chart's appVersion. |
| server.logLevel | string | `"info"` | `RUST_LOG` filter. The server logs JSON to stdout. |
| server.pod | object | `{}` | Extra pod options (orleap-common `pod`: nodeSelector, tolerations...). |
| server.replicas | int | `2` | Replicas. With two or more, a PodDisruptionBudget keeps one up. |
| server.resources | object | `{}` | Resources of the server's container and of its migrations. |
| server.resourcesPreset | string | `"small"` | orleap-common preset (nano, micro, small...), used when `resources` is empty. |
| server.storageUrl | string | `""` | The platform's storage service (kanzo-ui `services/storage`), `KEASY_STORAGE_URL`: every credential the server hands out for a connection is one it vends. Required. |
| services.auth-proxy.enabled | string | `"{{ .Values.authProxy.enabled }}"` |  |
| services.auth-proxy.ports.http.port | int | `4180` |  |
| services.auth-proxy.ports.http.targetPort | string | `"http"` |  |
| services.web.ports.http.port | int | `3000` |  |
| services.web.ports.http.targetPort | string | `"http"` |  |
| workloads.auth-proxy | object | `{"containers":{"proxy":{"env":{"OAUTH2_PROXY_API_ROUTES":"^/api/v1/","OAUTH2_PROXY_BACKEND_LOGOUT_URL":"{{ include \"keasy.internalRealmUrl\" . }}/protocol/openid-connect/logout?id_token_hint={id_token}","OAUTH2_PROXY_CLIENT_ID":"{{ .Values.oidc.clientId }}","OAUTH2_PROXY_CLIENT_SECRET":{"secretKeyRef":{"key":"client-secret","name":"{{ include \"keasy.authProxy.secretName\" . }}"}},"OAUTH2_PROXY_CODE_CHALLENGE_METHOD":"S256","OAUTH2_PROXY_COOKIE_NAME":"__Host-session","OAUTH2_PROXY_COOKIE_REFRESH":"1m","OAUTH2_PROXY_COOKIE_SAMESITE":"lax","OAUTH2_PROXY_COOKIE_SECRET":{"secretKeyRef":{"key":"cookie-secret","name":"{{ include \"keasy.authProxy.secretName\" . }}"}},"OAUTH2_PROXY_COOKIE_SECURE":"true","OAUTH2_PROXY_EMAIL_DOMAINS":"*","OAUTH2_PROXY_HTTP_ADDRESS":"0.0.0.0:4180","OAUTH2_PROXY_LOGIN_URL":"{{ include \"keasy.issuerUrl\" . }}/protocol/openid-connect/auth","OAUTH2_PROXY_OIDC_ISSUER_URL":"{{ include \"keasy.issuerUrl\" . }}","OAUTH2_PROXY_OIDC_JWKS_URL":"{{ include \"keasy.internalRealmUrl\" . }}/protocol/openid-connect/certs","OAUTH2_PROXY_PASS_ACCESS_TOKEN":"true","OAUTH2_PROXY_PROVIDER":"keycloak-oidc","OAUTH2_PROXY_PROXY_PREFIX":"/api/auth","OAUTH2_PROXY_REDEEM_URL":"{{ include \"keasy.internalRealmUrl\" . }}/protocol/openid-connect/token","OAUTH2_PROXY_REDIS_CONNECTION_URL":"{{ .Values.authProxy.redisUrl }}","OAUTH2_PROXY_REVERSE_PROXY":"true","OAUTH2_PROXY_SCOPE":"{{ .Values.authProxy.scope }}","OAUTH2_PROXY_SESSION_STORE_TYPE":"{{ ternary \"redis\" \"cookie\" (not (empty .Values.authProxy.redisUrl)) }}","OAUTH2_PROXY_SKIP_OIDC_DISCOVERY":"true","OAUTH2_PROXY_SKIP_PROVIDER_BUTTON":"true","OAUTH2_PROXY_UPSTREAMS":"http://{{ include \"orleap-common.lib.object.nameById\" (dict \"rootContext\" . \"collection\" \"services\" \"identifier\" \"web\") }}:3000","OAUTH2_PROXY_VALIDATE_URL":"{{ include \"keasy.internalRealmUrl\" . }}/protocol/openid-connect/userinfo","OAUTH2_PROXY_WHITELIST_DOMAINS":"{{ .Values.authProxy.whitelistDomains | default (printf \".%s\" .Values.domain) }}"},"image":{"registry":"quay.io","repository":"oauth2-proxy/oauth2-proxy","tag":"v7.15.5"},"livenessProbe":{"httpGet":{"path":"/ping","port":"http"},"periodSeconds":20},"ports":{"http":{"containerPort":4180}},"readinessProbe":{"httpGet":{"path":"/ready","port":"http"},"periodSeconds":10},"resourcesPreset":"nano"}},"enabled":"{{ .Values.authProxy.enabled }}","pdb":{"enabled":false,"maxUnavailable":1},"pod":{"annotations":{"checksum/config":"{{ include \"keasy.checksum.authProxy\" . }}"}},"replicas":2,"type":"deployment"}` | The edge (oauth2-proxy), configured as kanzo-ui's `auth-proxy`. |
| workloads.web | object | `{"autoscaling":{"enabled":false,"maxReplicas":6,"minReplicas":2,"targetCPUUtilizationPercentage":80},"containers":{"web":{"env":{"KEASY_API_URL":"{{ include \"keasy.apiUrl\" . }}","KEASY_BASE_DOMAIN":"{{ .Values.domain }}","KEASY_MEMBERS_URL":"{{ .Values.members.url }}","KEASY_OIDC_CLIENT_ID":"{{ .Values.oidc.clientId }}","KEASY_OIDC_ISSUER_URL":"{{ include \"keasy.issuerUrl\" . }}","KEASY_OIDC_JWKS_URL":"{{ include \"keasy.internalRealmUrl\" . }}/protocol/openid-connect/certs"},"image":{"registry":"ghcr.io","repository":"kanzo-tech/keasy-web","tag":""},"livenessProbe":{"failureThreshold":3,"periodSeconds":20},"ports":{"http":{"containerPort":3000}},"readinessProbe":{"periodSeconds":10},"resourcesPreset":"small","startupProbe":{"failureThreshold":12,"periodSeconds":5}}},"pdb":{"enabled":false,"maxUnavailable":1},"pod":{"annotations":{"checksum/config":"{{ include \"keasy.checksum.web\" . }}"},"securityContext":{"fsGroup":101,"runAsGroup":101,"runAsUser":100}},"replicas":2,"type":"deployment"}` | The web, one for every organization. Stateless: it holds no secret and no session, so it scales freely. |
