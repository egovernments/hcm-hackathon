#!/usr/bin/env bash
# Runs inside clickhouse/clickhouse-server (offline): builds one reporting mart file on
# made-up data and prints what it wrote. Used by test_reporting_marts.py.
#
#   build_marts.sh <mart file> <campaign> [<root>]   the file is read from /ddl, the sources from /tests
#
# Output, one fact per line (tab-separated):
#   rows  <phase> <table> <all rows> <rows of t1> <rows of other tenants> <rows of other campaigns>
#         <rows of t1 under another root project>
# phases: first (t1 built), second (t1 built again), after_t2 (then t2 built).
# A count that does not apply (the table has no such column) is -1.
set -euo pipefail

file="$1"
campaign="$2"
root="${3:-}"
ch() { clickhouse local --path /tmp/db "$@"; }

ch --multiquery -q "CREATE DATABASE analytics ENGINE = Atomic; CREATE DATABASE unifyhack_workspace ENGINE = Atomic;"
ch --multiquery < /tests/analytics_sources.sql

# Fixed-seed random rows for every source table, made to join: tenants t1/t2 and campaigns
# CMP-A/CMP-B by row number, ids drawn from a pool of 25, millisecond times within 2026.
# Projects form two trees: k0 and k1 are root projects, every other project sits under one of them.
ch --format TSVRaw -q "
SELECT concat('INSERT INTO analytics.', table, ' SELECT * REPLACE (', arrayStringConcat(arrayConcat(
         arrayMap(c -> 'if(rowNumberInAllBlocks() % 2 = 0, ''t1'', ''t2'') AS tenant_id', arrayFilter(c -> c = 'tenant_id', names)),
         arrayMap(c -> 'if(intDiv(rowNumberInAllBlocks(), 2) % 2 = 0, ''CMP-A'', ''CMP-B'') AS campaign_number', arrayFilter(c -> c = 'campaign_number', names)),
         arrayMap(c -> 'if(cityHash64(id) % 25 < 2, '''', concat(''k'', toString(cityHash64(id) % 2), ''.k'', toString(cityHash64(id) % 25))) AS project_hierarchy',
                  arrayFilter(c -> c = 'project_hierarchy', names)),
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

# Marts 16-19 read the project roots table, so it is built first for the tenant.
roots_file=15a_reporting_project_roots.sql
build() {
  if [[ "$file" != "$roots_file" ]]; then
    ch --multiquery --param_tenant="$1" --param_root="" < "/ddl/$roots_file"
  fi
  ch --multiquery --param_tenant="$1" --param_campaign="$campaign" --param_root="$root" < "/ddl/$file"
}

counts() {
  for t in $(ch --format TSV -q "SELECT name FROM system.tables WHERE database = 'unifyhack_workspace' AND engine = 'MergeTree' ORDER BY name"); do
    if [[ "$t" == rpt_project_roots && "$file" != "$roots_file" ]]; then continue; fi
    cols=$(ch --format TSV -q "SELECT groupArray(name) FROM system.columns WHERE database = 'unifyhack_workspace' AND table = '$t'")
    t1="-1"; other_tenant="-1"; other_campaign="-1"
    if [[ "$cols" == *"'tenant_id'"* ]]; then
      t1="countIf(tenant_id = 't1')"; other_tenant="countIf(tenant_id NOT IN ('t1', 't2'))"
    fi
    if [[ "$cols" == *"'campaign_number'"* && -n "$campaign" ]]; then
      other_campaign="countIf(campaign_number != '$campaign')"
    fi
    other_root="-1"
    if [[ "$cols" == *"'root_project_id'"* && -n "$root" ]]; then
      other_root="countIf(tenant_id = 't1' AND root_project_id != '$root')"
    fi
    echo -e "rows\t$1\t$t\t$(ch --format TSV -q "SELECT count(), $t1, $other_tenant, $other_campaign, $other_root FROM unifyhack_workspace.$t")"
  done
}

build t1
counts first
build t1
counts second
build t2
counts after_t2
