#!/usr/bin/env bash
# After new campaign data goes live: check it, export, load, apply the access policy to ClickHouse, compare. About 3 minutes.
# Safe to repeat.
#   ./refresh.sh check [FILE]   only says what the new data would change
#   ./refresh.sh                does it all, and stops at the first problem
# Access comes before the comparison and after the load: people can't read a new column until the policy has been applied to it.
set -euo pipefail
cd "$(dirname "$0")"
node ../storage/preflight.mjs ${2:-}
[ "${1:-}" = check ] && exit 0
flock ../storage/state/export.lock node ../storage/export.mjs
node load.mjs
bad=""
# The access owner's own timer applies the rules every 5 minutes, and only one can run at a time, so wait for it.
apply() { cd ../access; for n in 1 2 3 4 5 6 7 8; do out=$(./access apply --tool clickhouse 2>&1) && { echo "$out"; ./access check --tool clickhouse; return; }; grep -q "Another apply is running" <<<"$out" || break; sleep 10; done; echo "$out"; return 1; }
( apply ) || bad="$bad access"
node --test test/same-numbers.test.mjs test/people.test.mjs test/roles.test.mjs test/sql-page.test.mjs || bad="$bad warehouse-tests"
( cd ../storage && node --test test/files.test.mjs ) || bad="$bad storage-tests"
node ch.mjs "SELECT 'SMC 2026 coverage' AS what, coalesce(place, 'national') AS where_to, t AS treated_where_target, g AS target, round(100 * t / g, 2) AS percent, a AS treated FROM (SELECT arrayJoin([NULL, lga, state]) AS place, sum(cov_treated) AS t, sum(target) AS g, sum(treated) AS a FROM campaign.fact_performance WHERE campaign = 'SMC 2026' GROUP BY 1) WHERE place IS NULL OR place IN ('Belepim', 'Zemebodor') ORDER BY g DESC"
[ -z "$bad" ] && echo "All done." || { echo "PROBLEM in:$bad. If it is access: new columns stay closed, and columns the policy has just closed may still be open."; exit 1; }
