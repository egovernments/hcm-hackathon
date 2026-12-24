#!/bin/bash
# Starts the app on the made-up figures with one command: ./start.sh, then open http://127.0.0.1:8518
# The first time it also fetches and builds what is missing, which takes ten to twenty minutes. Ctrl+C stops everything.
# Needs git, Node 24, Python 3.12 and ClickHouse, through Docker or as a program. Everything listens on this machine only. With Docker, sent emails arrive in a test inbox.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p state/start; L=$PWD/state/start

while read -r p what; do
  if (exec 3<>"/dev/tcp/127.0.0.1/$p") 2>/dev/null; then echo "Port $p ($what) is already in use. Stop that program first."; exit 1; fi
done <<'PORTS'
1025 test inbox, incoming mail
8514 export
8515 links and email
8516 test inbox, the page
8518 app
8524 ClickHouse
8527 report writer
8535 data service
PORTS

once() {                 # name, command: done once; a second start skips it
  [ -e "$L/$1.done" ] && return
  echo "First time: $1"
  (eval "$2") > "$L/$1.log" 2>&1 || { tail -n 15 "$L/$1.log"; echo "That failed. The whole output is in state/start/$1.log"; exit 1; }
  touch "$L/$1.done"
}
venv() { echo "python3.12 -m venv $1/.venv && $1/.venv/bin/python -m pip install -q -r $1/requirements.txt"; }
once "lenspack" "rm -rf lenspack && lenspack-changes/apply.sh && cd lenspack && npx --yes pnpm@9.12.3 install --frozen-lockfile && npx --yes pnpm@9.12.3 build"
once "packages" "for d in platform/access platform/identity/lib/node services/share ui/app; do npm ci --prefix \$d; done"
once "app" "npm run build --prefix ui/app"
once "export service" "$(venv services/export)"
once "report writer" "$(venv platform/writer)"
once "made-up data" "mkdir -p app/data && node app/scripts/build-data.mjs app/data/reporting.duckdb"
once "keys of this machine" "python3.12 platform/identity/identity render"

pids=() mail="Emails can't be sent: the test inbox needs Docker"
inbox() { docker compose -f services/share/compose.yaml "$@" > "$L/inbox.log" 2>&1; }
stop() { trap - EXIT; kill "${pids[@]}" 2>/dev/null; wait; if [[ $mail == Sent* ]]; then inbox stop; fi; if [ -n "$docker" ]; then docker compose -f platform/warehouse/compose.yaml stop clickhouse > /dev/null 2>&1; fi; }
docker=; if docker info > /dev/null 2>&1; then docker=yes; elif ! command -v "${CLICKHOUSE:-clickhouse}" > /dev/null; then echo "The figures live in ClickHouse. Install Docker, or the program: https://clickhouse.com/docs/install"; exit 1; fi
trap stop EXIT
trap 'exit 0' INT TERM
run() { (cd "$2" && exec env "${@:3}") > "$L/$1.log" 2>&1 & pids+=($!); }
ready() {                # name, address, words in the answer
  for _ in $(seq 1 120); do
    case "$(curl -s -m 5 -H 'x-demo-role: national' -H 'x-demo-person: national' "$2" || true)" in *"$3"*) return ;; esac
    sleep 1
  done
  tail -n 15 "$L/$1.log"; echo "$1 did not start. Its output is in state/start/$1.log"; exit 1
}
if inbox up -d; then mail="Sent emails: http://127.0.0.1:8516"; fi
if [ -n "$docker" ]; then platform/warehouse/setup.sh figures > "$L/clickhouse.log" 2>&1 || { tail -n 15 "$L/clickhouse.log"; exit 1; }
else run clickhouse platform/warehouse ./local.sh; ready clickhouse http://127.0.0.1:8524/ping Ok; node platform/warehouse/ch.mjs --file platform/warehouse/sql/setup.sql; fi
there=$(node platform/warehouse/ch.mjs "SELECT 'in place' FROM system.databases WHERE name = 'reporting'")
if [[ $there != *"in place"* || ! -e platform/warehouse/.env.data-service ]]; then node platform/warehouse/reporting.mjs app/data/reporting.duckdb; fi
run data platform/access node data-service/server.mjs
ready data http://127.0.0.1:8535/api/campaign measures
run share services/share SHARE_SIGN_IN=both SHARE_TICKETS=off node server.mjs
run export services/export .venv/bin/python server.py
run writer platform/writer .venv/bin/python server.py
run app ui/app node server/server.mjs
ready export http://127.0.0.1:8514/healthz ok
ready writer http://127.0.0.1:8527/healthz ok
ready app http://127.0.0.1:8518/healthz '"model":true'
printf '%s\n' "$mail" "Report writer: http://127.0.0.1:8527" "Ready: http://127.0.0.1:8518   Ctrl+C stops everything."
wait -n; echo "One of the programs stopped. Look in state/start/"; exit 1
