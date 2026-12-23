#!/bin/bash
# All tests that need no running service, or only the parts you name: ./test.sh [ci] [data] [field] [engine] [access] [share] [writer] [export] [app]
# The parts and their tests stand in ci/test.sh, which the workflow on GitHub uses too. Needs Node 24 and Python 3.12.
cd "$(dirname "$0")" || exit 1
parts=("$@")
[ $# -gt 0 ] || mapfile -t parts < <(sed -nE 's/^([a-z]+)\)$/\1/p' ci/test.sh)
[ ${#parts[@]} -gt 0 ] || { echo "No parts found in ci/test.sh."; exit 1; }
failed=()
for part in "${parts[@]}"; do
  echo "== $part"
  ci/test.sh "$part" || failed+=("$part")
done
if [ ${#failed[@]} -gt 0 ]; then echo "Failed: ${failed[*]}"; exit 1; fi
echo "All passed: ${parts[*]}"
