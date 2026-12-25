#!/usr/bin/env bash
# After new campaign data goes live: check it, export, load it for people (campaign) and for the reports (reporting), apply the access policy
# to ClickHouse, compare. About 45 minutes on a busy machine.
# Safe to repeat.
#   ./refresh.sh check [FILE]   only says what the new data would change
#   ./refresh.sh                does it all, and stops at the first problem
# Access comes before the comparison and after the load: people can't read a new column until the policy has been applied to it.
set -euo pipefail
cd "$(dirname "$0")"
node ../storage/preflight.mjs ${2:-}
[ "${1:-}" = check ] && exit 0
# One copy of the file for everything after it: reporting.mjs wants a copy, and a file that changes meanwhile must show.
live=$(realpath ../../app/data/reporting.duckdb); work=$(mktemp -d); trap 'rm -rf "${work:?}"' EXIT; cp -p "$live" "$work/data.duckdb"
flock ../storage/state/export.lock node ../storage/export.mjs
node load.mjs
bad=""
node reporting.mjs "$work/data.duckdb" || bad="$bad reports"
# The access owner's own timer applies the rules every 5 minutes, and only one can run at a time, so wait for it.
apply() { cd ../access; for _ in 1 2 3 4 5 6 7 8; do out=$(./access apply --tool clickhouse 2>&1) && { echo "$out"; ./access check --tool clickhouse; return; }; grep -q "Another apply is running" <<<"$out" || break; sleep 10; done; echo "$out"; return 1; }
( apply ) || bad="$bad access"
node same-copies.mjs "$work/data.duckdb" || bad="$bad copies"
cmp -s "$live" "$work/data.duckdb" || { echo "The data file changed while this ran. Run it again."; bad="$bad file"; }
node --test test/same-numbers.test.mjs test/people.test.mjs test/roles.test.mjs test/sql-page.test.mjs || bad="$bad warehouse-tests"
( cd ../storage && node --test test/files.test.mjs ) || bad="$bad storage-tests"
node ch.mjs "SELECT 'SMC 2026 coverage' AS what, coalesce(place, 'national') AS where_to, t AS treated_where_target, g AS target, round(100 * t / g, 2) AS percent, a AS treated FROM (SELECT arrayJoin([NULL, lga, state]) AS place, sum(cov_treated) AS t, sum(target) AS g, sum(treated) AS a FROM campaign.fact_performance WHERE campaign = 'SMC 2026' GROUP BY 1) WHERE place IS NULL OR place IN ('Belepim', 'Zemebodor') ORDER BY g DESC"
[ -z "$bad" ] && echo "All done, for people and for the reports. Superset's own file is separate: see README.md." || { echo "PROBLEM in:$bad. If it is access: new columns stay closed, and columns the policy has just closed may still be open. If it is reports or copies: the reports may still show the old data."; exit 1; }
