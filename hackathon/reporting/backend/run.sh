#!/usr/bin/env bash
# Build and run the backend on http://127.0.0.1:8100 . "./run.sh test" runs the tests.
set -euo pipefail
cd "$(dirname "$0")"
# Built from the reporting folder, which holds both the backend and the frontend.
build() { docker build -q -f Dockerfile "$@" .. >/dev/null; }
build -t unifyhack-reporting

if [ "${1:-}" = "test" ]; then
  build --target ui-check # lints and tests the screen
  exec docker run --rm unifyhack-reporting python -m pytest -q -p no:cacheprovider tests
fi

conf="${UNIFYHACK_CONFIG:-$HOME/.config/unifyhack}"
args=()
for name in clickhouse app anthropic; do
  if [ -f "$conf/$name.env" ]; then args+=(--env-file "$conf/$name.env"); fi
done
docker rm -f unifyhack-reporting >/dev/null 2>&1 || true
# Published on localhost only: there is no sign-in yet.
docker run -d --name unifyhack-reporting -p 127.0.0.1:8100:8000 \
  --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges "${args[@]}" unifyhack-reporting >/dev/null
echo "Running at http://127.0.0.1:8100"
