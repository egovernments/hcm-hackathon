#!/usr/bin/env bash
# Tests for deploy.sh. Nothing reaches the sandbox: ssh and rsync are replaced by stubs that only
# record their arguments. Git mode is not covered, because it fetches the branch from GitHub.
#
# Run from anywhere: bash shared-health-campaign-calendar/tests/deploy_test.sh
set -uo pipefail

here="$(cd "$(dirname "$0")/.." && pwd)"   # shared-health-campaign-calendar/
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# Stubs: each call appends "<command> <arguments>" to calls.log and succeeds.
mkdir -p "$work/bin"
for cmd in ssh rsync; do
  printf '#!/bin/sh\necho "%s $*" >> "%s/calls.log"\n' "$cmd" "$work" > "$work/bin/$cmd"
  chmod +x "$work/bin/$cmd"
done

passed=0 failed=0
run() {   # run deploy.sh with the stubs; sets $status, $out (stdout + stderr) and $calls
  : > "$work/calls.log"
  out="$(cd "$here" && PATH="$work/bin:$PATH" HCM_SANDBOX=test-sandbox ./deploy.sh "$@" 2>&1)"
  status=$?
  calls="$(cat "$work/calls.log")"
}
check() {  # check <description> <condition...>
  local what="$1"; shift
  if "$@"; then passed=$((passed + 1)); echo "ok   $what"
  else failed=$((failed + 1)); echo "FAIL $what"; echo "     status=$status"; echo "     output: $out"; echo "     calls:  $calls"; fi
}
has() { [[ "$1" == *"$2"* ]]; }

run --help
check "--help prints the usage and succeeds" eval '[ $status -eq 0 ] && has "$out" "./deploy.sh <dir> [name]"'

run
check "no arguments prints the usage and fails" eval '[ $status -ne 0 ] && has "$out" "./deploy.sh <dir> [name]"'

run list
check "list runs hack-list on the sandbox" eval '[ $status -eq 0 ] && has "$calls" "ssh -o BatchMode=yes -o ConnectTimeout=15 test-sandbox hack-list"'

run logs
check "logs without a service name fails before connecting" eval '[ $status -ne 0 ] && has "$out" "logs needs a service name" && [ -z "$calls" ]'

run remove calendar
check "remove runs hack-remove for the named service" eval '[ $status -eq 0 ] && has "$calls" "test-sandbox hack-remove calendar"'

run --local "$work"
check "a folder without a Dockerfile is refused" eval '[ $status -ne 0 ] && has "$out" "no Dockerfile" && [ -z "$calls" ]'

run --local console Bad_Name
check "an invalid service name is refused before connecting" eval '[ $status -ne 0 ] && has "$out" "service name" && [ -z "$calls" ]'

run secrets console
check "secrets needs a .env.sandbox file and uploads nothing without it" eval '[ $status -ne 0 ] && has "$out" ".env.sandbox" && [ -z "$calls" ]'

run --local console
check "--local uploads the folder without .env files or node_modules" \
  eval 'has "$calls" "rsync -az --delete" && has "$calls" "--exclude .env --exclude .env.*" && has "$calls" "--exclude node_modules"'
check "--local names the service after its folder and deploys it" \
  eval '[ $status -eq 0 ] && has "$calls" "exec hack-deploy console --env-file" && has "$calls" "else exec hack-deploy console"'

run --local console web --port 3000
check "--local passes the given name and options on to hack-deploy" eval '[ $status -eq 0 ] && has "$calls" "exec hack-deploy web --port 3000"'

echo "$passed passed, $failed failed"
[ "$failed" -eq 0 ]
