# keasy

keasy on Kubernetes: the one web that serves every organization, the edge in front of it (oauth2-proxy), and one server per organization. Keycloak, the realm declarations and the session store are the platform's and are not deployed here.

![Version: 0.1.0](https://img.shields.io/badge/Version-0.1.0-informational?style=flat-square) ![AppVersion: 0.0.4](https://img.shields.io/badge/AppVersion-0.0.4-informational?style=flat-square)

Built on [orleap-common](https://gitlab.orleap.com/orleap/helm-charts): every Kubernetes object is
rendered by the library from `values.yaml`, and `templates/_helpers.tpl` adds one server per entry of
`organizations` to those values before it does.

## What it deploys

| Component | Image | What it is |
|-----------|-------|------------|
| `web` | `ghcr.io/kanzo-tech/keasy-web` | The one web for every organization. It reads the organization from the host (`<alias>.<domain>`) and forwards `/api/v1` to that organization's server. Stateless, scalable. |
| `auth-proxy` | `quay.io/oauth2-proxy/oauth2-proxy` | The edge (kanzo-ui's `auth-proxy`): signs the person in as keasy's client and forwards the access token to the web. Optional (`authProxy.enabled`). |
| `server-<alias>` | `ghcr.io/kanzo-tech/keasy-server` | One per organization: its own Deployment, Service, SQLite volume and Secret. One replica, `Recreate`. |

Not deployed, and expected to exist:

- **Keycloak**, with the `kanzo` realm, keasy's client and every organization declared in it (kanzo-ui's `auth-realm`).
- The **Redis/Valkey** the edge keeps sessions in, if `authProxy.redisUrl` is set.
- The **object store** (S3/STS) the servers' connections point at.

## Install

```console
helm dependency build deploy/helm/keasy
helm install keasy deploy/helm/keasy -n keasy --create-namespace -f my-values.yaml
```

[`ci/orgs-values.yaml`](ci/orgs-values.yaml) is a complete example: two organizations, the edge and
an Ingress with TLS. The chart refuses to render without `domain`, `keycloak.url`, at least one
organization with its `secretKey` (or `existingSecret`) and, with the edge, its secrets.

### Adding an organization

1. Declare it in the realm (kanzo-ui's `auth-realm`, `x-organization` with the same alias).
2. Add it to `organizations`, with a new key: `openssl rand -base64 32`. Keep that key: it seals the
   credentials the server stores, and the server will not open its database with another one.
3. `helm upgrade`. Its host joins the Ingress when the chart builds the hosts.

### Upgrading

Each server keeps its organization in SQLite, which allows a single writer: a server is never
scaled, and an upgrade stops the old pod before the new one starts (a few seconds of downtime per
organization). There are no migrations; a release that changes the schema says so. The database
volumes are kept when the release is uninstalled (`server.persistence.retain`).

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
| domain | string | `""` | Base domain. Every organization is served at `<alias>.<domain>`; the web reads the organization from that subdomain. |
| keycloak.url | string | `""` | Keycloak's origin as the browser reaches it, e.g. `https://auth.example.com`. The issuer every token names is derived from it, so it must be exactly what Keycloak's KC_HOSTNAME is. |
| keycloak.internalUrl | string | `""` | Keycloak's origin inside the cluster, e.g. `http://keycloak.auth.svc:8080`. Keys, token redemption and logout go through it. Empty: `keycloak.url`. |
| keycloak.realm | string | `"kanzo"` | Realm keasy's client and organizations are declared in. |
| oidc.clientId | string | `"keasy"` | keasy's OIDC client, declared in the realm by kanzo-ui's auth-realm. |
| authProxy | object | `{"clientSecret":"","cookieSecret":"","enabled":true,"existingSecret":"","extraEnv":{},"redisUrl":"","scope":"openid email profile organization:* keasy-api","whitelistDomains":""}` | Edge in front of the web (oauth2-proxy, kanzo-ui's `auth-proxy`): it signs the person in as keasy's client, keeps the session and forwards the access token to the web. One proxy serves every organization. |
| authProxy.enabled | bool | `true` | Deploy the edge. Off only when something else signs people in and forwards the token; the web never does it by itself. |
| authProxy.clientSecret | string | `""` | Client secret of `oidc.clientId` in Keycloak. Ignored with `existingSecret`. |
| authProxy.cookieSecret | string | `""` | Cookie secret: 16, 24 or 32 bytes (`openssl rand -base64 32 | head -c 32`). Ignored with `existingSecret`. |
| authProxy.existingSecret | string | `""` | Secret holding `client-secret` and `cookie-secret`, managed outside the chart (sealed-secrets, external-secrets...). The two values above are then ignored. |
| authProxy.redisUrl | string | `""` | Redis/Valkey sessions are kept in, e.g. `redis://valkey.auth.svc:6379`, as the platform runs it. Empty: sessions live in the cookie itself. |
| authProxy.scope | string | `"openid email profile organization:* keasy-api"` | Scopes requested: keasy's API in `aud` and every organization the person belongs to. |
| authProxy.whitelistDomains | string | `""` | Domains the edge may redirect back to after sign-in. Empty: `.<domain>`, every organization. |
| authProxy.extraEnv | object | `{}` | Extra oauth2-proxy variables (`OAUTH2_PROXY_*`), merged over the chart's. |
| server | object | `{"env":{},"image":{"registry":"ghcr.io","repository":"kanzo-tech/keasy-server","tag":""},"logLevel":"info","persistence":{"accessModes":["ReadWriteOnce"],"retain":true,"size":"1Gi","storageClass":""},"pod":{},"resources":{},"resourcesPreset":"small","s3":{"endpointUrl":"","stsEndpointUrl":""},"workspaceName":"Workspace"}` | Defaults of every organization's server. Each entry of `organizations` can override any of these keys. |
| server.image.tag | string | `""` | Empty: the chart's appVersion. |
| server.logLevel | string | `"info"` | `RUST_LOG` filter. The server logs JSON to stdout. |
| server.workspaceName | string | `"Workspace"` | Name the organization's workspace takes the first time it starts. |
| server.s3 | object | `{"endpointUrl":"","stsEndpointUrl":""}` | S3 and STS endpoints of a non-AWS object store (SeaweedFS, MinIO...). Empty: AWS. The credentials are not here: they are connections stored by the server (through the API or `bootstrap`). |
| server.s3.endpointUrl | string | `""` | `AWS_ENDPOINT_URL_S3`. |
| server.s3.stsEndpointUrl | string | `""` | `AWS_ENDPOINT_URL_STS`. |
| server.persistence | object | `{"accessModes":["ReadWriteOnce"],"retain":true,"size":"1Gi","storageClass":""}` | The server's SQLite database. SQLite allows one writer, so every server runs one replica and an update stops the old pod before the new one starts. |
| server.persistence.storageClass | string | `""` | Empty: the cluster's default (or `global.storageClass`). |
| server.persistence.retain | bool | `true` | Keep the volume when the release is uninstalled: it holds the organization's dashboards, members and sealed credentials. |
| server.resources | object | `{}` | Resources of each server's container. |
| server.resourcesPreset | string | `"small"` | orleap-common preset (nano, micro, small...), used when `resources` is empty. |
| server.env | object | `{}` | Extra variables of each server's container (orleap-common `env` map). |
| server.pod | object | `{}` | Extra pod options (orleap-common `pod`: nodeSelector, tolerations...). |
| organizations | object | `{}` | Organizations, keyed by their alias in Keycloak (the subdomain they are served at). Each one gets its own server: a Deployment, a Service named `<fullname>-server-<alias>` (the web addresses it by that name), a volume and a Secret. Every key of `server` can be overridden per organization. |
| global.imageRegistry | string | `""` | Registry for every image, in place of each image's own. |
| global.imagePullSecrets | list | `[]` | Pull secrets of every pod, e.g. `[ghcr-pull]` while the images are private. |
| global.storageClass | string | `""` | Storage class of every volume without its own. |
| global.labels | object | `{}` |  |
| global.annotations | object | `{}` |  |
| defaultPodOptions.automountServiceAccountToken | bool | `false` |  |
| defaultPodOptions.enableServiceLinks | bool | `false` |  |
| defaultPodOptions.securityContext.runAsNonRoot | bool | `true` |  |
| defaultPodOptions.securityContext.seccompProfile.type | string | `"RuntimeDefault"` |  |
| defaultPodOptions.podAntiAffinityPreset | string | `"soft"` |  |
| defaultContainerOptions.image.pullPolicy | string | `"IfNotPresent"` |  |
| defaultContainerOptions.securityContext.allowPrivilegeEscalation | bool | `false` |  |
| defaultContainerOptions.securityContext.readOnlyRootFilesystem | bool | `true` |  |
| defaultContainerOptions.securityContext.capabilities.drop[0] | string | `"ALL"` |  |
| workloads.web | object | `{"autoscaling":{"enabled":false,"maxReplicas":6,"minReplicas":2,"targetCPUUtilizationPercentage":80},"containers":{"web":{"env":{"KEASY_API_URL":"{{ include \"keasy.apiUrl\" . }}","KEASY_BASE_DOMAIN":"{{ .Values.domain }}","KEASY_OIDC_CLIENT_ID":"{{ .Values.oidc.clientId }}","KEASY_OIDC_ISSUER_URL":"{{ include \"keasy.issuerUrl\" . }}","KEASY_OIDC_JWKS_URL":"{{ include \"keasy.internalRealmUrl\" . }}/protocol/openid-connect/certs"},"image":{"registry":"ghcr.io","repository":"kanzo-tech/keasy-web","tag":""},"livenessProbe":{"failureThreshold":3,"periodSeconds":20},"ports":{"http":{"containerPort":3000}},"readinessProbe":{"periodSeconds":10},"resourcesPreset":"small","startupProbe":{"failureThreshold":12,"periodSeconds":5}}},"pdb":{"enabled":false,"maxUnavailable":1},"pod":{"annotations":{"checksum/config":"{{ include \"keasy.checksum.web\" . }}"},"securityContext":{"fsGroup":101,"runAsGroup":101,"runAsUser":100}},"replicas":2,"type":"deployment"}` | The web, one for every organization. Stateless: it holds no secret and no session, so it scales freely. |
| workloads.auth-proxy | object | `{"containers":{"proxy":{"env":{"OAUTH2_PROXY_API_ROUTES":"^/api/v1/","OAUTH2_PROXY_BACKEND_LOGOUT_URL":"{{ include \"keasy.internalRealmUrl\" . }}/protocol/openid-connect/logout?id_token_hint={id_token}","OAUTH2_PROXY_CLIENT_ID":"{{ .Values.oidc.clientId }}","OAUTH2_PROXY_CLIENT_SECRET":{"secretKeyRef":{"key":"client-secret","name":"{{ include \"keasy.authProxy.secretName\" . }}"}},"OAUTH2_PROXY_CODE_CHALLENGE_METHOD":"S256","OAUTH2_PROXY_COOKIE_NAME":"__Host-session","OAUTH2_PROXY_COOKIE_REFRESH":"1m","OAUTH2_PROXY_COOKIE_SAMESITE":"lax","OAUTH2_PROXY_COOKIE_SECRET":{"secretKeyRef":{"key":"cookie-secret","name":"{{ include \"keasy.authProxy.secretName\" . }}"}},"OAUTH2_PROXY_COOKIE_SECURE":"true","OAUTH2_PROXY_EMAIL_DOMAINS":"*","OAUTH2_PROXY_HTTP_ADDRESS":"0.0.0.0:4180","OAUTH2_PROXY_LOGIN_URL":"{{ include \"keasy.issuerUrl\" . }}/protocol/openid-connect/auth","OAUTH2_PROXY_OIDC_ISSUER_URL":"{{ include \"keasy.issuerUrl\" . }}","OAUTH2_PROXY_OIDC_JWKS_URL":"{{ include \"keasy.internalRealmUrl\" . }}/protocol/openid-connect/certs","OAUTH2_PROXY_PASS_ACCESS_TOKEN":"true","OAUTH2_PROXY_PROVIDER":"keycloak-oidc","OAUTH2_PROXY_PROXY_PREFIX":"/api/auth","OAUTH2_PROXY_REDEEM_URL":"{{ include \"keasy.internalRealmUrl\" . }}/protocol/openid-connect/token","OAUTH2_PROXY_REDIS_CONNECTION_URL":"{{ .Values.authProxy.redisUrl }}","OAUTH2_PROXY_REVERSE_PROXY":"true","OAUTH2_PROXY_SCOPE":"{{ .Values.authProxy.scope }}","OAUTH2_PROXY_SESSION_STORE_TYPE":"{{ ternary \"redis\" \"cookie\" (not (empty .Values.authProxy.redisUrl)) }}","OAUTH2_PROXY_SKIP_OIDC_DISCOVERY":"true","OAUTH2_PROXY_SKIP_PROVIDER_BUTTON":"true","OAUTH2_PROXY_UPSTREAMS":"http://{{ include \"orleap-common.lib.object.nameById\" (dict \"rootContext\" . \"collection\" \"services\" \"identifier\" \"web\") }}:3000","OAUTH2_PROXY_VALIDATE_URL":"{{ include \"keasy.internalRealmUrl\" . }}/protocol/openid-connect/userinfo","OAUTH2_PROXY_WHITELIST_DOMAINS":"{{ .Values.authProxy.whitelistDomains | default (printf \".%s\" .Values.domain) }}"},"image":{"registry":"quay.io","repository":"oauth2-proxy/oauth2-proxy","tag":"v7.15.5"},"livenessProbe":{"httpGet":{"path":"/ping","port":"http"},"periodSeconds":20},"ports":{"http":{"containerPort":4180}},"readinessProbe":{"httpGet":{"path":"/ready","port":"http"},"periodSeconds":10},"resourcesPreset":"nano"}},"enabled":"{{ .Values.authProxy.enabled }}","pdb":{"enabled":false,"maxUnavailable":1},"pod":{"annotations":{"checksum/config":"{{ include \"keasy.checksum.authProxy\" . }}"}},"replicas":2,"type":"deployment"}` | The edge (oauth2-proxy), configured as kanzo-ui's `auth-proxy`. |
| services.web.ports.http.port | int | `3000` |  |
| services.web.ports.http.targetPort | string | `"http"` |  |
| services.auth-proxy.enabled | string | `"{{ .Values.authProxy.enabled }}"` |  |
| services.auth-proxy.ports.http.port | int | `4180` |  |
| services.auth-proxy.ports.http.targetPort | string | `"http"` |  |
| secrets.auth-proxy.enabled | string | `"{{ and .Values.authProxy.enabled (not .Values.authProxy.existingSecret) }}"` |  |
| secrets.auth-proxy.stringData.client-secret | string | `"{{ .Values.authProxy.clientSecret }}"` |  |
| secrets.auth-proxy.stringData.cookie-secret | string | `"{{ .Values.authProxy.cookieSecret }}"` |  |
| persistence.web-tmp | object | `{"advancedMounts":{"web":{"web":[{"path":"/tmp","subPath":"tmp"},{"path":"/app/web/.next/cache","subPath":"next-cache"}]}},"type":"emptyDir"}` | Scratch space of the web: Next's image cache and /tmp, on a read-only root filesystem. |
| ingresses.main | object | `{"annotations":{},"certManager":{},"className":"","enabled":false,"hosts":[],"tls":[]}` | The way in for every organization. With no `hosts`, the chart routes `<alias>.<domain>` of every organization to the edge (to the web when `authProxy.enabled` is false). With `tls: [{}]` the certificate is `<fullname>-tls` and covers every host. |
