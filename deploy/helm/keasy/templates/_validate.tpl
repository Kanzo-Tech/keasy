{{/*
Values keasy cannot run without, refused at render time: a wrong one would
otherwise only show up as a server that will not start or a sign-in loop.
*/}}
{{- define "keasy.validate" -}}
{{- $v := .Values -}}
{{- if not $v.domain -}}
  {{- fail "keasy: `domain` is required: every organization is served at <alias>.<domain>" -}}
{{- end -}}
{{- if not $v.keycloak.url -}}
  {{- fail "keasy: `keycloak.url` is required: Keycloak's origin as the browser reaches it (its KC_HOSTNAME)" -}}
{{- end -}}
{{- if not $v.server.storageUrl -}}
  {{- fail "keasy: `server.storageUrl` is required: the platform's storage service, which vends every connection's credentials" -}}
{{- end -}}
{{- if not $v.database.existingSecret -}}
  {{- if not (and $v.database.url $v.database.migratorUrl) -}}
    {{- fail "keasy: `database.url` and `database.migratorUrl` (or `database.existingSecret`) are required: keasy_app's and keasy_migrator's URLs to the keasy database" -}}
  {{- end -}}
{{- end -}}
{{- if and $v.server.existingSecret $v.server.bootstrap -}}
  {{- fail "keasy: `server.bootstrap` cannot go with `server.existingSecret`; put it in that Secret under `bootstrap.json` and set `server.bootstrapInSecret: true`" -}}
{{- end -}}
{{- if eq (toString $v.openbao.enabled) "true" -}}
  {{- if $v.openbao.url -}}
    {{- fail "keasy: `openbao.url` names an OpenBao of the deployment's, and `openbao.enabled` runs the chart's own: set one" -}}
  {{- end -}}
  {{- if not $v.openbao.issuer -}}
    {{- fail "keasy: `openbao.issuer` is required with `openbao.enabled`: the cluster's service-account issuer, which OpenBao trusts by OIDC discovery" -}}
  {{- end -}}
  {{- if not $v.openbao.existingSecret -}}
    {{- fail "keasy: `openbao.existingSecret` is required with `openbao.enabled`: a Secret with `database-url` (the openbao database's) and `unseal-key` (32 bytes, base64)" -}}
  {{- end -}}
{{- end -}}
{{- range $alias := $v.organizations -}}
  {{- if not (regexMatch "^[a-z0-9]([-a-z0-9]*[a-z0-9])?$" $alias) -}}
    {{- fail (printf "keasy: organization %q: the alias must be a DNS label (lowercase letters, digits and '-'), it is a subdomain" $alias) -}}
  {{- end -}}
{{- end -}}

{{- if and (eq (toString $v.authProxy.enabled) "true") (not $v.authProxy.existingSecret) -}}
  {{- if not $v.authProxy.clientSecret -}}
    {{- fail "keasy: `authProxy.clientSecret` (or `authProxy.existingSecret`) is required: the client secret of keasy's client in Keycloak" -}}
  {{- end -}}
  {{- if not (has (len $v.authProxy.cookieSecret) (list 16 24 32)) -}}
    {{- fail "keasy: `authProxy.cookieSecret` must be 16, 24 or 32 characters long (`openssl rand -base64 32 | head -c 32`)" -}}
  {{- end -}}
{{- end -}}

{{- end -}}
