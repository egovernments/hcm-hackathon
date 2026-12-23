#!/usr/bin/env bash
# Tests for console/build-shared-calendar.sh. No real build runs: yarn is replaced by a stub that
# records its calls and writes a small fake build, and the app and output folders are temporary.
#
# Run from anywhere: bash shared-health-campaign-calendar/tests/build_shared_calendar_test.sh
set -uo pipefail

here="$(cd "$(dirname "$0")/.." && pwd)"   # shared-health-campaign-calendar/
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# Stub yarn: logs "yarn <args> PUBLIC_PATH=<value>"; "yarn build" writes a fake build whose
# index.html loads globalConfigs.js from $STUB_BASE (default: the PUBLIC_PATH it was given).
mkdir -p "$work/bin"
cat > "$work/bin/yarn" <<'STUB'
#!/bin/sh
echo "yarn $* PUBLIC_PATH=${PUBLIC_PATH:-}" >> "$STUB_LOG"
if [ "$1" = build ]; then
  mkdir -p build/static
  printf '<script src=%sglobalConfigs.js></script>' "${STUB_BASE:-$PUBLIC_PATH}" > build/index.html
  echo app > build/main.1a2b.js
  echo map > build/main.1a2b.js.map
  echo img > build/static/logo.png
  echo "the app's own settings" > build/globalConfigs.js
fi
STUB
chmod +x "$work/bin/yarn"

passed=0 failed=0
run() {   # run the build script against a fresh fake app; sets $status, $out and $calls
  rm -rf "$work/app" "$work/out"; : > "$work/yarn.log"
  mkdir -p "$work/app" && echo '{}' > "$work/app/package.json"
  out="$(PATH="$work/bin:$PATH" STUB_LOG="$work/yarn.log" SHARED_CALENDAR_APP="${APP_DIR:-$work/app}" \
         SHARED_CALENDAR_OUT="$work/out" "$here/console/build-shared-calendar.sh" 2>&1)"
  status=$?
  calls="$(cat "$work/yarn.log")"
}
check() {  # check <description> <condition...>
  local what="$1"; shift
  if "$@"; then passed=$((passed + 1)); echo "ok   $what"
  else failed=$((failed + 1)); echo "FAIL $what"; echo "     status=$status"; echo "     output: $out"; echo "     calls:  $calls"; fi
}
has() { [[ "$1" == *"$2"* ]]; }

APP_DIR="$work/missing" run
check "a missing calendar app is refused before building" eval '[ $status -ne 0 ] && has "$out" "pull the exception-handlers branch" && [ -z "$calls" ]'

run
check "installs from the lockfile, then builds for /shared-calendar/" eval '[ $status -eq 0 ] && [ "$calls" = "$(printf "yarn install --frozen-lockfile --non-interactive PUBLIC_PATH=\nyarn build PUBLIC_PATH=/shared-calendar/")" ]'
check "copies the build, folders included, without source maps" eval '[ -f "$work/out/main.1a2b.js" ] && [ -f "$work/out/static/logo.png" ] && [ ! -e "$work/out/main.1a2b.js.map" ]'
check "puts the sandbox globalConfigs.js in place of the app's own" eval 'cmp -s "$work/out/globalConfigs.js" "$here/console/shared-calendar/globalConfigs.js"'

STUB_BASE=/calendar/ run
check "fails when the build does not load its files from /shared-calendar/" eval '[ $status -ne 0 ] && has "$out" "does not load its files from /shared-calendar/"'

echo "$passed passed, $failed failed"
[ "$failed" -eq 0 ]
