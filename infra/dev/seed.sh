#!/bin/sh
# Fetch every dev seed's data: each infra/dev/{demos,examples}/<name>/fetch.sh pins
# its own downloads by digest and unpacks them into its gitignored data/, which
# the compose `s3-init` service uploads. A second run is a no-op.
#
# With names (`seed.sh bikeshare snb`), only those seeds: what CI's suite reads,
# so it does not depend on a download no test uses. Without, every one.
set -eu

here=$(cd "$(dirname "$0")" && pwd)

for fetch in "$here"/demos/*/fetch.sh "$here"/examples/*/fetch.sh; do
  name=$(basename "$(dirname "$fetch")")
  if [ "$#" -gt 0 ]; then
    case " $* " in *" $name "*) ;; *) continue ;; esac
  fi
  sh "$fetch"
done
