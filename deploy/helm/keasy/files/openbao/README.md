# OpenBao, as the chart runs it

`openbao.hcl` is kanzo-ui's `services/secrets/openbao.hcl`, copied unchanged from
kanzo-tech/ui@2c73988f1e2da493914cf93760443eed1d1e320c (the commit that shipped the secrets
service, released in 0.64.0). Do not edit it here: change it there and copy it again.

`provision.sh` is the Kubernetes rendering of kanzo-ui's `services/secrets/access/main.tf`: Transit,
the server's policy and its role, applied as `provision` after every install and upgrade. It is a
second expression of the same three things, kept beside the first in meaning, because Terraform in a
cluster needs a state store and a registry download that a one-shot `bao` does not.
What would reverse it: kanzo-ui shipping the secrets service for Kubernetes itself; then the chart
depends on that and both files go.
