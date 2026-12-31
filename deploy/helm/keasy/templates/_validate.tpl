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
{{- if $v.server.existingSecret -}}
  {{- if $v.server.bootstrap -}}
    {{- fail "keasy: `server.bootstrap` cannot go with `server.existingSecret`; put it in that Secret under `bootstrap.json` and set `server.bootstrapInSecret: true`" -}}
  {{- end -}}
{{- else -}}
  {{- if not $v.server.secretKey -}}
    {{- fail "keasy: `server.secretKey` (or `server.existingSecret`) is required: 32 random bytes, base64 (`openssl rand -base64 32`)" -}}
  {{- end -}}
  {{- if ne (len (b64dec $v.server.secretKey)) 32 -}}
    {{- fail "keasy: `server.secretKey` must be 32 bytes encoded in base64 (`openssl rand -base64 32`)" -}}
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
