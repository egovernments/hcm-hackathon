#!/usr/bin/env bash
# Clone the eGov HCM repos directly from egovernments into this folder.
# No forks: each nested directory is an independent clone with its own .git,
# and this parent folder is deliberately NOT a git repo.
# Idempotent: existing clones are left alone.
set -euo pipefail

UP=egovernments
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Blobless partial clone: full history, blobs fetched on demand. These repos are
# 44MB-534MB packed, so this matters.
clone() {
  local repo=$1 branch=$2 dir=$3; shift 3
  local paths=("$@") target="$ROOT/$dir" url="https://github.com/$UP/$repo.git"
  if [ -d "$target/.git" ]; then echo "  exists   $dir/"; return; fi

  if [ ${#paths[@]} -eq 0 ]; then
    git clone --quiet --filter=blob:none -b "$branch" "$url" "$target"
  else
    git clone --quiet --filter=blob:none --no-checkout -b "$branch" "$url" "$target"
    git -C "$target" sparse-checkout set "${paths[@]}"
    git -C "$target" checkout --quiet "$branch"
  fi
  echo "  cloned   $dir/  [$branch]"
}

echo "==> cloning into $ROOT"
clone health-campaign-services         master  health-campaign-services
clone health-campaign-devops           master  health-campaign-devops
clone health-campaign-field-worker-app master  health-campaign-field-worker-app

# master: React 19 health UIs (health-hrms, pgr, health-dss) plus the legacy
# health tree, which is the only place microplan exists.
clone DIGIT-Frontend master  DIGIT-Frontend      health/micro-ui-react19 health/micro-ui

# develop: core + workbench (the boundary screens live inside workbench).
clone DIGIT-Frontend develop DIGIT-Frontend-core micro-ui

clone DIGIT-UI-LIBRARIES develop DIGIT-UI-LIBRARIES react

echo
echo "done. origin = $UP/<repo> in every clone (no forks)"
