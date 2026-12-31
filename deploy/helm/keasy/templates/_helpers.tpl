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
  secrets.server           bootstrap.json, when there is one, unless existingSecret
  persistence.server-secret that Secret, at /run/keasy
  serviceAccounts.server   the server's identity: OpenBao logs it in by the token
                           projected for it (audience `openbao`)
  persistence.server-workload that token, at /var/run/secrets/openbao/token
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

{{- /* Secret: the bootstrap file. */ -}}
{{- if and $s.bootstrap (not $s.existingSecret) -}}
  {{- $_ := set $v.secrets $id (dict "templated" false "stringData" (dict "bootstrap.json" (toPrettyJson $s.bootstrap))) -}}
{{- end -}}
{{- if or $s.existingSecret $s.bootstrap -}}
  {{- $secretVolume := dict "type" "secret" "advancedMounts" (dict $id (dict "server" (list (dict "path" "/run/keasy" "readOnly" true)))) -}}
  {{- if $s.existingSecret -}}
    {{- $_ := set $secretVolume "name" $s.existingSecret -}}
  {{- else -}}
    {{- $_ := set $secretVolume "identifier" $id -}}
  {{- end -}}
  {{- $_ := set $v.persistence (printf "%s-secret" $id) $secretVolume -}}
{{- end -}}

{{- /* The secrets service: OpenBao logs the server in by its service account's token, projected
       for OpenBao's audience and rotated by the kubelet; the server reads it at each login. The
       deployment registers the account (system:serviceaccount:<namespace>:<fullname>-server) as
       the server's workload in OpenBao (kanzo-ui services/secrets). */ -}}
{{- $_ := set $v.serviceAccounts $id (dict "automountServiceAccountToken" false) -}}
{{- if include "keasy.secretsUrl" $root -}}
  {{- $_ := set $v.persistence (printf "%s-workload" $id) (dict "type" "custom"
        "volumeSpec" (dict "projected" (dict "sources" (list (dict "serviceAccountToken" (dict "audience" "openbao" "expirationSeconds" 3600 "path" "token")))))
        "advancedMounts" (dict $id (dict "server" (list (dict "path" "/var/run/secrets/openbao" "readOnly" true))))) -}}
{{- end -}}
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
      "RUST_LOG" ($s.logLevel | default "info") -}}
{{- with $v.keycloak.internalUrl -}}
  {{- $_ := set $env "KEASY_OIDC_INTERNAL_BASE_URL" (trimSuffix "/" .) -}}
{{- end -}}
{{- if or $s.bootstrap (and $s.existingSecret $s.bootstrapInSecret) -}}
  {{- $_ := set $env "KEASY_BOOTSTRAP_FILE" "/run/keasy/bootstrap.json" -}}
{{- end -}}
{{- $_ := set $env "KEASY_STORAGE_URL" $s.storageUrl -}}
{{- with include "keasy.secretsUrl" $root -}}
  {{- $_ := set $env "KEASY_SECRETS_URL" . -}}
  {{- $_ := set $env "KEASY_SECRETS_TOKEN_FILE" "/var/run/secrets/openbao/token" -}}
{{- end -}}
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
      "serviceAccount" (dict "identifier" $id)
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

{{/*
The secrets service the server logs in to: the chart's own OpenBao, or the one
`openbao.url` names, or none.
*/}}
{{- define "keasy.secretsUrl" -}}
{{- if eq (toString .Values.openbao.enabled) "true" -}}
  {{- printf "http://%s-openbao:8200" (include "orleap-common.lib.chart.fullname" .) -}}
{{- else -}}
  {{- .Values.openbao.url -}}
{{- end -}}
{{- end -}}

{{/*
The platform's secrets service, run by the chart when `openbao.enabled`: kanzo-ui's
services/secrets as Kubernetes runs it (files/openbao/README.md).

  workloads.openbao        one OpenBao, its storage the `openbao` database on the
                           platform's Postgres, unsealed at every start by the
                           static key in `openbao.existingSecret`
  configMaps.openbao       openbao.hcl (kanzo-ui's, unchanged) and the seal
  services.openbao         <fullname>-openbao:8200, what the server logs in to
  workloads.openbao-provision a Job after every install and upgrade: Transit, the
                           server's policy and role (files/openbao/provision.sh),
                           as the `provision` workload, by its own account

OpenBao trusts the cluster's service-account issuer (`openbao.issuer`) by OIDC
discovery and holds no secret of any workload's.
*/}}
{{- define "keasy.openbao" -}}
{{- $root := . -}}
{{- $v := .Values -}}
{{- $o := $v.openbao -}}
{{- if eq (toString $o.enabled) "true" -}}
{{- $fullname := include "orleap-common.lib.chart.fullname" $root -}}
{{- $namespace := include "orleap-common.lib.chart.namespace" $root -}}
{{- $subject := printf "system:serviceaccount:%s:%s-%%s" $namespace $fullname -}}
{{- $image := $o.image | default dict -}}
{{- $seal := printf "seal \"static\" {\n  current_key_id = %q\n  current_key    = \"env://SECRETS_UNSEAL_KEY\"\n}\n" (toString ($o.unsealKeyId | default "1")) -}}
{{- $config := dict "openbao.hcl" ($root.Files.Get "files/openbao/openbao.hcl") "seal.hcl" $seal "provision.sh" ($root.Files.Get "files/openbao/provision.sh") -}}
{{- $_ := set $v.configMaps "openbao" (dict "templated" false "data" $config) -}}
{{- $_ := set $v.persistence "openbao-config" (dict "type" "configMap" "identifier" "openbao"
      "advancedMounts" (dict
        "openbao" (dict "openbao" (list
          (dict "path" "/openbao/config/openbao.hcl" "subPath" "openbao.hcl" "readOnly" true)
          (dict "path" "/openbao/config/seal.hcl" "subPath" "seal.hcl" "readOnly" true)))
        "openbao-provision" (dict "provision" (list
          (dict "path" "/provision/provision.sh" "subPath" "provision.sh" "readOnly" true))))) -}}
{{- $_ := set $v.serviceAccounts "openbao" (dict "automountServiceAccountToken" false) -}}
{{- $_ := set $v.serviceAccounts "openbao-provision" (dict "automountServiceAccountToken" false) -}}
{{- $_ := set $v.persistence "openbao-workload" (dict "type" "custom"
      "volumeSpec" (dict "projected" (dict "sources" (list (dict "serviceAccountToken" (dict "audience" "openbao" "expirationSeconds" 3600 "path" "token")))))
      "advancedMounts" (dict "openbao-provision" (dict "provision" (list (dict "path" "/var/run/secrets/openbao" "readOnly" true))))) -}}
{{- $_ := set $v.persistence "openbao-tmp" (dict "type" "emptyDir" "advancedMounts" (dict
      "openbao" (dict "openbao" (list (dict "path" "/tmp")))
      "openbao-provision" (dict "provision" (list (dict "path" "/tmp"))))) -}}
{{- /* The image's `openbao` user (uid 100, gid 1000): its entrypoint, started as that user, runs
       OpenBao without dropping from root. */ -}}
{{- $user := dict "runAsUser" 100 "runAsGroup" 1000 "fsGroup" 1000 -}}
{{- $fromSecret := dict "secretKeyRef" (dict "name" $o.existingSecret "key" "database-url") -}}
{{- $unseal := dict "secretKeyRef" (dict "name" $o.existingSecret "key" "unseal-key") -}}
{{- $openbao := dict
      "image" $image
      "args" (list "server")
      "ports" (dict "http" (dict "containerPort" 8200))
      "env" (dict
        "BAO_PG_CONNECTION_URL" $fromSecret
        "BAO_ADDR" "http://127.0.0.1:8200"
        "SECRETS_UNSEAL_KEY" $unseal
        "SECRETS_ISSUER" $o.issuer
        "SECRETS_PROVISION_SUBJECT" (printf $subject "openbao-provision")
        "SKIP_SETCAP" "true")
      "readinessProbe" (dict "exec" (dict "command" (list "bao" "status")) "periodSeconds" 5 "timeoutSeconds" 5)
      "livenessProbe" (dict "httpGet" (dict "path" "/v1/sys/health?sealedcode=200&uninitcode=200" "port" "http") "periodSeconds" 20) -}}
{{- with $o.resources -}}{{- $_ := set $openbao "resources" . -}}{{- end -}}
{{- $_ := set $v.workloads "openbao" (dict
      "type" "deployment"
      "serviceAccount" (dict "identifier" "openbao")
      "replicas" 1
      "strategy" "Recreate"
      "pod" (dict "securityContext" $user "annotations" (dict "checksum/config" (toJson $config | sha256sum)))
      "containers" (dict "openbao" $openbao)) -}}
{{- $_ := set $v.services "openbao" (dict "workload" "openbao" "ports" (dict "http" (dict "port" 8200 "targetPort" "http"))) -}}
{{- $_ := set $v.workloads "openbao-provision" (dict
      "type" "job"
      "annotations" (dict "helm.sh/hook" "post-install,post-upgrade" "helm.sh/hook-delete-policy" "before-hook-creation,hook-succeeded")
      "serviceAccount" (dict "identifier" "openbao-provision")
      "job" (dict "backoffLimit" 3)
      "pod" (dict "securityContext" $user "restartPolicy" "OnFailure")
      "containers" (dict "provision" (dict
        "image" $image
        "command" (list "/bin/sh" "/provision/provision.sh")
        "env" (dict
          "BAO_ADDR" (printf "http://%s-openbao:8200" $fullname)
          "SERVER_SUBJECT" (printf $subject "server"))))) -}}
{{- end -}}
{{- end -}}
