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
{{- if not $v.organizations -}}
  {{- fail "keasy: `organizations` is empty: each organization needs its own server (see values.yaml)" -}}
{{- end -}}

{{- if and (eq (toString $v.authProxy.enabled) "true") (not $v.authProxy.existingSecret) -}}
  {{- if not $v.authProxy.clientSecret -}}
    {{- fail "keasy: `authProxy.clientSecret` (or `authProxy.existingSecret`) is required: the client secret of keasy's client in Keycloak" -}}
  {{- end -}}
  {{- if not (has (len $v.authProxy.cookieSecret) (list 16 24 32)) -}}
    {{- fail "keasy: `authProxy.cookieSecret` must be 16, 24 or 32 characters long (`openssl rand -base64 32 | head -c 32`)" -}}
  {{- end -}}
{{- end -}}

{{- range $alias, $org := $v.organizations -}}
  {{- $org = $org | default dict -}}
  {{- if not (regexMatch "^[a-z0-9]([-a-z0-9]*[a-z0-9])?$" $alias) -}}
    {{- fail (printf "keasy: organization %q: the alias must be a DNS label (lowercase letters, digits and '-'), it is a subdomain and part of a Service name" $alias) -}}
  {{- end -}}
  {{- if not (mustMergeOverwrite (deepCopy ($v.server | default dict)) (deepCopy $org)).storageUrl -}}
    {{- fail (printf "keasy: organization %q: `server.storageUrl` is required: the platform's storage service, which vends every connection's credentials" $alias) -}}
  {{- end -}}
  {{- $name := include "keasy.serverName" (dict "rootContext" $ "alias" $alias) -}}
  {{- if gt (len (printf "%s-data" $name)) 63 -}}
    {{- fail (printf "keasy: organization %q: %q is longer than 63 characters; shorten the release name or set fullnameOverride" $alias $name) -}}
  {{- end -}}
  {{- if $org.existingSecret -}}
    {{- if $org.bootstrap -}}
      {{- fail (printf "keasy: organization %q: `bootstrap` cannot go with `existingSecret`; put it in that Secret under `bootstrap.json` and set `bootstrapInSecret: true`" $alias) -}}
    {{- end -}}
  {{- else -}}
    {{- if not $org.secretKey -}}
      {{- fail (printf "keasy: organization %q: `secretKey` (or `existingSecret`) is required: 32 random bytes, base64 (`openssl rand -base64 32`)" $alias) -}}
    {{- end -}}
    {{- if ne (len (b64dec $org.secretKey)) 32 -}}
      {{- fail (printf "keasy: organization %q: `secretKey` must be 32 bytes encoded in base64 (`openssl rand -base64 32`)" $alias) -}}
    {{- end -}}
  {{- end -}}
{{- end -}}
{{- end -}}
