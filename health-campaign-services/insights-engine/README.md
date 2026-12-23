# Insights engine

The daily run behind Supervisor Next Best Action. It reads a campaign's ruleset, turns each rule into a query, and saves ranked insights with their evidence.

```
Ruleset (MDMS) ─► sqlgen.py ─► ClickHouse ─► evaluate.py ─► Postgres ─► app, Superset
```

## See a rule become SQL

No database needed:

```bash
python -m engine sql R03 --date 2026-12-22   # one rule
python -m engine sql --date 2026-12-22       # all of them
```

| In the rule | In the query |
|---|---|
| `condition.metric` | The inner query, from `metrics/<subject>/<METRIC>.sql` |
| `condition.operator` | The comparison sign, from a fixed list |
| `condition.threshold` | A bound value |
| `params` | Bound values, by name |
| `preconditions` | A joined query and one more comparison each |

`sql` prints values filled in so the query is readable. When it runs, they are bound parameters, so ruleset text can't become SQL.

**To add a metric:** add a `.sql` file that returns `boundary_code` and `value` (and `team_login` for TEAM rules). Any other column can be used as a `{placeholder}` in the rule's text.

## What happens when a rule has a mistake

Only that rule fails. The reason goes to `insights_run_rule.message`, the run ends as `PARTIAL`, and the other rules still run.

| Mistake | Result |
|---|---|
| The same `ruleId` on two rules | None of them runs, because the engine can't tell which is right |
| A `params` value of 0 or less | Rejected, here and in the MDMS schema |
| Unknown metric, operator, severity or `{placeholder}` | That rule fails |
| A number where a time is needed, or the reverse | That rule fails |

A rule can have any number of `preconditions`; all must be true. For TEAM rules, `VACCINATIONS_TODAY` and `RECORDS_TODAY` return 0 for an assigned team with no records. That 0 can also mean the team hasn't synced yet.

## Data source of each rule

The brief asks for each rule's data source to be documented (deliverable 6). A test compares this table with the SQL, so it can't go out of date.

| Rule | Severity | Tables its query reads |
|---|---|---|
| R01 | Critical | `dm_targets_base`, `project_task_entity` |
| R02 | Critical | `microplan_zones`, `project_task_entity` |
| R03 | High | `project_task_entity` |
| R04 | High | `project_task_entity` |
| R05 | High | `dm_targets_base`, `project_task_entity` |
| R06 | High | `dm_stock_transactions`, `project_task_entity` |
| R07 | High | `microplan_blocks`, `project_task_entity` |
| R08 | Medium | `dm_missed_children_daily_by_node` |
| R09 | Medium | `dm_cdd_sync_hourly` |
| R10 | Medium | `project_task_entity` |
| R11 | Medium | `project_task_entity` |
| R12 | Low | `project_task_entity` |

R02 and R07 are drafts, and their `microplan_*` tables are assumed. BOUNDARY rules that read `project_task_entity` also use the carré outlines from the campaign file.

## Which carré a record counts in

The app saves the carré the worker selected, even if they are standing in another one. So the engine doesn't trust it: `metrics/placed_records.sql` puts each record in the carré its GPS point falls in, and every BOUNDARY metric that reads records counts from there.

| GPS point | Counted in |
|---|---|
| Inside a carré's outline | That carré, whatever was selected |
| On an edge shared with the selected carré | The selected carré |
| Missing, 0,0, or outside every outline | The selected carré, as a fallback |

Outlines go in the campaign file as each boundary's `geometry`: a GeoJSON Polygon or MultiPolygon, longitude first. Holes are ignored. `insights_run.placement` records how many records were placed by GPS, how many of those moved, how many used the fallback, and how many carrés have no outline.

TEAM metrics count by login, so they don't use this.

## Run it

Python 3.9 or later.

```bash
pip install -r requirements.txt
export CLICKHOUSE_URL=... CLICKHOUSE_USER=... CLICKHOUSE_PASSWORD=...   # a read-only user
export INSIGHTS_DATABASE_URL=postgresql://...
export MDMS_SEARCH_URL=... MDMS_SCHEMA_CODE=... MDMS_AUTH_TOKEN=...

python -m engine init-db                                  # once
python -m engine check --campaign campaign.json           # does every query run?
python -m engine run   --campaign campaign.json           # the daily run
python -m engine brief CS1 --campaign campaign.json       # one facility's insights as JSON
```

Add `--ruleset file.json` to use a file instead of MDMS. A step in the daily cron job starts `run` at 17:00 campaign time, before the 18:00 meeting. Superset and the app read the results from the `insights_cards` view, where rules with the same `group` share one card. `insights_current` has every check, one row per rule. It exits with an error if any rule fails.

## Does it cover everything an insight needs?

| Needed | Status |
|---|---|
| Severity, issue, action, rule ID and version | Yes, from the rule |
| Evidence: summary, value, unit, threshold, context | Yes, rule text plus query results |
| Boundary, locality, team, health facility | Yes, from the campaign file |
| Days flagged in a row; cleared since yesterday | Yes, from the previous day's run |
| Every check saved, not only those that fired | Yes |
| Re-runs add no duplicates; old rule versions kept | Yes |
| Changed rule without a new version | Rejected and logged |
| Readiness log | Yes: `insights_run`, and `insights_run_rule` with the exact rule used |
| R02 and R07 (zones, blocks) | **Blocked:** draft queries exist and work on invented shapes, but the `microplan_zones` and `microplan_blocks` tables are assumed. When the data arrives, correct the queries and remove both metrics from `BLOCKED` in `sqlgen.py` |
| Records counted where they happened | Yes, by GPS, see below. **Needs real carré outlines** in the campaign file; tested on made-up ones |
| R08 by GPS | **No:** its table is already totalled per carré, so records can't be moved |
| Campaign, facility and team assignments from HCM | **Not built:** read from a JSON file, see `examples/campaign.json` |
| 17:00 cron job | **Not built** |
| Push notification | **Not built:** the send API is still open |
| API for the app | **Not built:** `brief` prints the JSON it would return |
| Penalty model | **Not built:** not defined yet |
| Supervisor feedback and the manager's report | **Not built:** a separate feedback engine |

Everything marked "not built" is ours to build; no other team is involved.

## Assumptions to check on real data

- Table and column names come from the mock, not from the real database. Run `check` first.
- Guessed, with no source at all: the boundary and date columns in `dm_targets_base` and `dm_missed_children_daily_by_node`, and in `dm_stock_transactions` the date column and the `event_type` and `reason` values.
- `project_task_entity` has `latitude` and `longitude` columns. The backend's task record has both but no GPS accuracy, so poor readings can't be filtered out.
- Delivery records carry the household's saved GPS, not a new reading at vaccination.
- `created_time` and `synced_hour` are date-times, not epoch numbers.
- `created_time` is when the record was made on the device. If it is when the record synced, R10 and R12 are wrong.
- Planned coverage is a straight line: campaign day divided by total days.
- R10 counts entries from `project_task_entity`, not `dm_suspected_fraud` as in the brief, so that `entriesPerMinute` takes effect.

## Tests

They drop and recreate tables. Use throwaway databases only.

```bash
docker run -d --rm --name nba-ch -p 127.0.0.1:18123:8123 -e CLICKHOUSE_PASSWORD=test clickhouse/clickhouse-server:latest-alpine
docker run -d --rm --name nba-pg -p 127.0.0.1:15432:5432 -e POSTGRES_PASSWORD=test postgres:16-alpine
export CLICKHOUSE_URL=http://localhost:18123 CLICKHOUSE_PASSWORD=test
export INSIGHTS_DATABASE_URL=postgresql://postgres:test@localhost:15432/postgres
python -m unittest tests.test_engine
```
