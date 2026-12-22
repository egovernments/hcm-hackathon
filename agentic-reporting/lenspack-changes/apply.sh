#!/usr/bin/env bash
# Fetches the public lenspack at the commit we built on, and applies our patches to it.   lenspack-changes/apply.sh [folder]
# The folder is ../lenspack beside this one unless you name another. It must not exist yet.
set -euo pipefail
commit=6a63153
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
to="${1:-$here/../lenspack}"
if [ -e "$to" ]; then echo "$to exists already. Remove it or name another folder." >&2; exit 1; fi
git clone --quiet https://github.com/theflywheel/lenspack.git "$to"
cd "$to"
git checkout --quiet "$commit"
for p in "$here"/0*.patch; do
  git apply --index --whitespace=nowarn "$p"
  echo "applied $(basename "$p")"
done
echo "Done. Next: cd \"$PWD\" && pnpm install --frozen-lockfile && pnpm build"
