#!/usr/bin/env bash
# Runs inside clickhouse/clickhouse-server (offline): builds one reporting mart file on
# made-up data and prints what it wrote. Used by test_reporting_marts.py.
#
#   build_marts.sh <mart file> <campaign>      the file is read from /ddl, the sources from /tests
#
# Output, one fact per line (tab-separated):
#   rows  <phase> <table> <all rows> <rows of t1> <rows of other tenants> <rows of other campaigns>
# phases: first (t1 built), second (t1 built again), after_t2 (then t2 built).
# A count that does not apply (the table has no such column) is -1.
set -euo pipefail

file="$1"
campaign="$2"
ch() { clickhouse local --path /tmp/db "$@"; }

ch --multiquery -q "CREATE DATABASE analytics ENGINE = Atomic; CREATE DATABASE unifyhack_workspace ENGINE = Atomic;"
ch --multiquery < /tests/analytics_sources.sql

# Fixed-seed random rows for every source table, made to join: tenants t1/t2 and campaigns
# CMP-A/CMP-B by row number, ids drawn from a pool of 25, millisecond times within 2026.
ch --format TSVRaw -q "
SELECT concat('INSERT INTO analytics.', table, ' SELECT * REPLACE (', arrayStringConcat(arrayConcat(
         arrayMap(c -> 'if(rowNumberInAllBlocks() % 2 = 0, ''t1'', ''t2'') AS tenant_id', arrayFilter(c -> c = 'tenant_id', names)),
         arrayMap(c -> 'if(intDiv(rowNumberInAllBlocks(), 2) % 2 = 0, ''CMP-A'', ''CMP-B'') AS campaign_number', arrayFilter(c -> c = 'campaign_number', names)),
         arrayMap(c -> concat('concat(''k'', toString(cityHash64(', c, ') % 25)) AS ', c),
                  arrayFilter((c, t) -> c != 'tenant_id' AND t IN ('String', 'LowCardinality(String)')
                                        AND (c = 'id' OR endsWith(c, '_id') OR endsWith(c, 'reference_id')), names, types)),
         arrayMap(c -> concat('toInt64(1767225600000 + cityHash64(', c, ') % 31536000000) AS ', c),
                  arrayFilter((c, t) -> t = 'Int64' AND c LIKE '%time%', names, types))), ', '),
       ') FROM generateRandom(''',
       arrayStringConcat(arrayMap((c, t) -> concat('\`', c, '\` ', replaceAll(t, '''', '''''')), names, types), ', '),
       ''', 42, 8, 3) LIMIT 400;')
FROM (SELECT table, groupArray(name) AS names, groupArray(type) AS types
      FROM (SELECT table, name, type FROM system.columns
            WHERE database = 'analytics' AND default_kind NOT IN ('MATERIALIZED', 'ALIAS') ORDER BY table, position)
      GROUP BY table)
ORDER BY table" > /tmp/fill.sql
ch --multiquery < /tmp/fill.sql

build() { ch --multiquery --param_tenant="$1" --param_campaign="$campaign" < "/ddl/$file"; }

counts() {
  for t in $(ch --format TSV -q "SELECT name FROM system.tables WHERE database = 'unifyhack_workspace' ORDER BY name"); do
    cols=$(ch --format TSV -q "SELECT groupArray(name) FROM system.columns WHERE database = 'unifyhack_workspace' AND table = '$t'")
    t1="-1"; other_tenant="-1"; other_campaign="-1"
    if [[ "$cols" == *"'tenant_id'"* ]]; then
      t1="countIf(tenant_id = 't1')"; other_tenant="countIf(tenant_id NOT IN ('t1', 't2'))"
    fi
    if [[ "$cols" == *"'campaign_number'"* && -n "$campaign" ]]; then
      other_campaign="countIf(campaign_number != '$campaign')"
    fi
    echo -e "rows\t$1\t$t\t$(ch --format TSV -q "SELECT count(), $t1, $other_tenant, $other_campaign FROM unifyhack_workspace.$t")"
  done
}

build t1
counts first
build t1
counts second
build t2
counts after_t2
