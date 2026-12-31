{{/*
Keycloak's realm as the browser reaches it: the issuer every token names.
*/}}
{{- define "keasy.issuerUrl" -}}
{{- printf "%s/realms/%s" (trimSuffix "/" .Values.keycloak.url) .Values.keycloak.realm -}}
{{- end -}}

{{/*
Keycloak's realm inside the cluster: keys, token redemption, logout.
*/}}
{{- define "keasy.internalRealmUrl" -}}
{{- printf "%s/realms/%s" (trimSuffix "/" (.Values.keycloak.internalUrl | default .Values.keycloak.url)) .Values.keycloak.realm -}}
{{- end -}}

{{/*
The address the web forwards an organization's /api/v1 to: the one server, under
the organization's alias, which the web puts in place of `{tenant}`. The server
reads the workspace from that first path segment.
*/}}
{{- define "keasy.apiUrl" -}}
{{- printf "http://%s:8080/{tenant}" (include "orleap-common.lib.object.nameById" (dict "rootContext" . "collection" "services" "identifier" "server")) -}}
{{- end -}}

{{/*
The Secret the edge reads its client and cookie secrets from.
*/}}
{{- define "keasy.authProxy.secretName" -}}
{{- .Values.authProxy.existingSecret | default (printf "%s-auth-proxy" (include "orleap-common.lib.chart.fullname" .)) -}}
{{- end -}}

{{/*
Pod checksums. orleap-common hashes every configMap and secret of the release
into one annotation; each workload hashes only what it reads instead, so a
change to the edge does not restart the server.
*/}}
{{- define "keasy.checksum.web" -}}
{{- toJson (dict "domain" .Values.domain "keycloak" .Values.keycloak "oidc" .Values.oidc) | sha256sum -}}
{{- end -}}

{{- define "keasy.checksum.authProxy" -}}
{{- toJson (dict "authProxy" .Values.authProxy "keycloak" .Values.keycloak "oidc" .Values.oidc) | sha256sum -}}
{{- end -}}

{{/*
Adds the server — one for every organization — to the orleap-common
collections, so the library renders it like any object declared in values:

  workloads.server         Deployment, `server.replicas`, rolling: it holds no
                           state, and an init container applies the release's
                           migrations first (sqlx takes a lock in Postgres, so
                           two pods starting at once migrate once)
  services.server          <fullname>-server:8080, what KEASY_API_URL points at
  secrets.server           secret-key (+ bootstrap.json), unless existingSecret
  persistence.server-secret that Secret, at /run/keasy
  secrets.database         url + migrator-url, unless database.existingSecret
  configMaps.server-branding the branding, when there is one
  persistence.server-tmp   /tmp on a read-only root filesystem

Must run after orleap-common.loader.init and before loader.generate.
*/}}
{{- define "keasy.server" -}}
{{- $root := . -}}
{{- $v := .Values -}}
{{- $s := $v.server -}}
{{- $id := "server" -}}

{{- /* Secret: the sealing key and the bootstrap file. */ -}}
{{- if not $s.existingSecret -}}
  {{- $data := dict "secret-key" $s.secretKey -}}
  {{- if $s.bootstrap -}}
    {{- $_ := set $data "bootstrap.json" (toPrettyJson $s.bootstrap) -}}
  {{- end -}}
  {{- $_ := set $v.secrets $id (dict "templated" false "stringData" $data) -}}
{{- end -}}
{{- $secretVolume := dict "type" "secret" "advancedMounts" (dict $id (dict "server" (list (dict "path" "/run/keasy" "readOnly" true)))) -}}
{{- if $s.existingSecret -}}
  {{- $_ := set $secretVolume "name" $s.existingSecret -}}
{{- else -}}
  {{- $_ := set $secretVolume "identifier" $id -}}
{{- end -}}
{{- $_ := set $v.persistence (printf "%s-secret" $id) $secretVolume -}}
{{- $_ := set $v.persistence (printf "%s-tmp" $id) (dict "type" "emptyDir" "advancedMounts" (dict $id (dict "server" (list (dict "path" "/tmp"))))) -}}

{{- /* The database's two URLs: keasy_app's, which the server queries as, and keasy_migrator's,
       which owns the tables and migrates them. */ -}}
{{- $databaseSecret := $v.database.existingSecret -}}
{{- if not $databaseSecret -}}
  {{- $databaseSecret = printf "%s-database" (include "orleap-common.lib.chart.fullname" $root) -}}
  {{- $_ := set $v.secrets "database" (dict "templated" false
        "stringData" (dict "url" $v.database.url "migrator-url" $v.database.migratorUrl)) -}}
{{- end -}}
{{- $url := dict "secretKeyRef" (dict "name" $databaseSecret "key" "url") -}}
{{- $migratorUrl := dict "secretKeyRef" (dict "name" $databaseSecret "key" "migrator-url") -}}

{{- /* Environment. */ -}}
{{- $env := dict
      "KEASY_DATABASE_URL" $url
      "KEASY_OIDC_ISSUER_URL" (include "keasy.issuerUrl" $root)
      "KEASY_OIDC_CLIENT_ID" $v.oidc.clientId
      "KEASY_SECRET_KEY_FILE" "/run/keasy/secret-key"
      "RUST_LOG" ($s.logLevel | default "info") -}}
{{- with $v.keycloak.internalUrl -}}
  {{- $_ := set $env "KEASY_OIDC_INTERNAL_BASE_URL" (trimSuffix "/" .) -}}
{{- end -}}
{{- if or $s.bootstrap (and $s.existingSecret $s.bootstrapInSecret) -}}
  {{- $_ := set $env "KEASY_BOOTSTRAP_FILE" "/run/keasy/bootstrap.json" -}}
{{- end -}}
{{- $_ := set $env "KEASY_STORAGE_URL" $s.storageUrl -}}
{{- with $s.aiHosts -}}{{- $_ := set $env "KEASY_AI_HOSTS" (join "," .) -}}{{- end -}}

{{- /* Branding. */ -}}
{{- if $s.branding -}}
  {{- $cm := printf "%s-branding" $id -}}
  {{- $_ := set $v.configMaps $cm (dict "templated" false "data" (dict "branding.yml" (toYaml (dict "branding" $s.branding)))) -}}
  {{- $_ := set $v.persistence $cm (dict "type" "configMap" "identifier" $cm
        "advancedMounts" (dict $id (dict "server" (list (dict "path" "/etc/keasy/branding.yml" "subPath" "branding.yml" "readOnly" true))))) -}}
  {{- $_ := set $env "KEASY_BRANDING_FILE" "/etc/keasy/branding.yml" -}}
{{- end -}}
{{- $env = mustMergeOverwrite $env (deepCopy ($s.env | default dict)) -}}

{{- /* Workload. */ -}}
{{- $pod := mustMergeOverwrite
      (dict "securityContext" (dict "runAsUser" 999 "runAsGroup" 999 "fsGroup" 999))
      (deepCopy ($s.pod | default dict)) -}}
{{- $annotations := mustMergeOverwrite (dict "checksum/config" (toJson (dict "keycloak" $v.keycloak "oidc" $v.oidc "server" $s "database" $v.database) | sha256sum)) ($pod.annotations | default dict) -}}
{{- $_ := set $pod "annotations" $annotations -}}
{{- $image := $s.image | default dict -}}
{{- $container := dict
      "image" $image
      "ports" (dict "http" (dict "containerPort" 8080))
      "env" $env
      "livenessProbe" (dict "httpGet" (dict "path" "/healthz/live" "port" "http") "periodSeconds" 20)
      "readinessProbe" (dict "httpGet" (dict "path" "/healthz/ready" "port" "http") "periodSeconds" 10 "timeoutSeconds" 5)
      "startupProbe" (dict "httpGet" (dict "path" "/healthz/live" "port" "http") "periodSeconds" 5 "failureThreshold" 12) -}}
{{- $migrate := dict
      "image" $image
      "args" (list "migrate")
      "env" (dict "KEASY_DATABASE_URL" $migratorUrl "RUST_LOG" ($s.logLevel | default "info")) -}}
{{- if $s.resources -}}
  {{- $_ := set $container "resources" $s.resources -}}
  {{- $_ := set $migrate "resources" $s.resources -}}
{{- else if $s.resourcesPreset -}}
  {{- $_ := set $container "resourcesPreset" $s.resourcesPreset -}}
  {{- $_ := set $migrate "resourcesPreset" $s.resourcesPreset -}}
{{- end -}}
{{- $_ := set $v.workloads $id (dict
      "type" "deployment"
      "replicas" ($s.replicas | default 2)
      "pod" $pod
      "initContainers" (dict "migrate" $migrate)
      "containers" (dict "server" $container)
      "pdb" (dict "enabled" (ge (int ($s.replicas | default 2)) 2) "maxUnavailable" 1)) -}}

{{- $_ := set $v.services $id (dict "workload" $id "ports" (dict "http" (dict "port" 8080 "targetPort" "http"))) -}}
{{- end -}}

{{/*
Gives `ingresses.main` a host per entry of `organizations`, `<alias>.<domain>`,
routed to the edge (or to the web without one), unless the values name the
hosts. With no organization listed, one wildcard host, `*.<domain>`: every
organization, including one created in Keycloak after the install — which needs
a wildcard certificate (a DNS-01 issuer with cert-manager).
*/}}
{{- define "keasy.ingress" -}}
{{- $v := .Values -}}
{{- $ing := get ($v.ingresses | default dict) "main" -}}
{{- if and $ing (include "orleap-common.lib.isEnabled" (dict "object" $ing "context" .)) (not $ing.hosts) -}}
  {{- $target := ternary "auth-proxy" "web" (eq (toString $v.authProxy.enabled) "true") -}}
  {{- $aliases := $v.organizations | default (list "*") -}}
  {{- $hosts := list -}}
  {{- range $alias := $aliases | sortAlpha -}}
    {{- $hosts = append $hosts (dict "host" (printf "%s.%s" $alias $v.domain)
          "paths" (list (dict "path" "/" "pathType" "Prefix" "service" (dict "identifier" $target "port" "http")))) -}}
  {{- end -}}
  {{- $_ := set $ing "hosts" $hosts -}}
{{- end -}}
{{- end -}}
