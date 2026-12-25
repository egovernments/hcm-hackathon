#!/bin/sh
# Copies the synthetic database that 8510 serves now into the throwaway Superset. Run it after the data is rebuilt.
# The rows of single visits are always mixed within a day (mix.mjs): their stored order is the order of the visits, and the time is closed.
#   ./refresh.sh            mix, put in place, restart
#   ./refresh.sh prepare    only make data/next.duckdb. Nothing changes for anybody
#   ./refresh.sh place      put data/next.duckdb in place. Superset reads it at its next start. Changes nothing if
#                           the data 8510 serves is not exactly what was prepared, or if an earlier file is still kept
#   ./refresh.sh check      is the file in place the same data as 8510's, whatever the order of its rows?
#   ./refresh.sh back       the file from before the last change. Superset reads it at its next start
set -e
cd "$(dirname "$0")"
mkdir -p data backups
LIVE=../../../app/data/reporting.duckdb; KEPT=backups/before-refresh.duckdb; MADE=backups/next.sha256
sum() { sha256sum < "$1" | cut -d' ' -f1; }
stop() { echo "Nothing changed: $1" >&2; exit 1; }
# The earlier file is the only way back, so it is never overwritten. After `back` it is the file in place, and nothing can be lost.
free() { [ ! -e "$KEPT" ] || cmp -s "$KEPT" data/reporting.duckdb || stop "$KEPT is still kept as the way back. When the last change is checked, move that file away yourself, then try again."; }
prepare() {
  rm -f data/next.duckdb "$MADE"; from=$(sum "$LIVE"); node mix.mjs "$LIVE" data/next.duckdb
  [ "$(sum "$LIVE")" = "$from" ] || { rm -f data/next.duckdb; stop "8510's data changed meanwhile. Run ./refresh.sh prepare again."; }
  echo "$from $(sum data/next.duckdb)" > "$MADE"
}
place() {
  { [ -s data/next.duckdb ] && [ -s "$MADE" ]; } || stop "run ./refresh.sh prepare first."
  free; read -r from next < "$MADE"
  [ "$(sum "$LIVE")" = "$from" ] && [ ! -e "$LIVE.wal" ] || stop "data/next.duckdb was not made from the data 8510 serves now. Run ./refresh.sh prepare again."
  [ "$(sum data/next.duckdb)" = "$next" ] || stop "data/next.duckdb is not the file that was prepared. Run ./refresh.sh prepare again."
  # Kept outside data/, which Superset can read. The old file may still hold the old order.
  [ ! -e data/reporting.duckdb ] || cp -p data/reporting.duckdb backups/before-refresh.new; [ ! -e backups/before-refresh.new ] || mv backups/before-refresh.new "$KEPT"
  mv data/next.duckdb data/reporting.duckdb; rm -f "$MADE"
}
case "${1:-all}" in
  prepare) prepare ;;
  place) place ;;
  check) node mix.mjs --check "$LIVE" data/reporting.duckdb ;;
  back) [ -s "$KEPT" ] || stop "there is no earlier file."
    cp -p "$KEPT" data/back.duckdb && mv data/back.duckdb data/reporting.duckdb ;;
  all) free; prepare; place; docker compose restart superset ;;
  *) sed -n 4,9p "$0"; exit 2 ;;
esac
