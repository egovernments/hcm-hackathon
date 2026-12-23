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
| Missing, 0,0, a poor reading, or outside every outline | The selected carré, as a fallback |

A reading is poor when its `location_accuracy` is worse than `maxGpsAccuracyMetres` (see Campaign settings). The default is 50 m, the limit the HCM analytics tables use for invalid GPS. An accuracy of 0 means the app didn't report one; those points are kept.

Outlines go in the campaign file as each boundary's `geometry`: a GeoJSON Polygon or MultiPolygon, longitude first. Holes are ignored. `insights_run_finish.placement` records how many records were placed by GPS, how many of those moved, how many used the fallback, how many of those had a poor reading, and how many carrés have no outline.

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
| Readiness log | Yes: `insights_run` (start), `insights_run_finish` (end and status), and `insights_run_rule` with the exact rule used |
| R02 and R07 (zones, blocks) | **Blocked:** draft queries exist and work on invented shapes, but the pipeline has no table with planned zones or blocks, so `microplan_zones` and `microplan_blocks` are assumed. When the data arrives, correct the queries and remove both metrics from `BLOCKED` in `sqlgen.py` |
| Records counted where they happened | Yes, by GPS, see below. **Needs real carré outlines** in the campaign file; tested on made-up ones |
| R08 by GPS | **No:** its table is already totalled per carré, so records can't be moved |
| Campaign, facility and team assignments from HCM | **Not built:** read from a JSON file, see `examples/campaign.json` |
| 17:00 cron job | **Not built** |
| Push notification | **Not built:** the send API is still open |
| API for the app | **Not built:** `brief` prints the JSON it would return |
| Penalty model | **Not built:** not defined yet |
| Supervisor feedback and the manager's report | **Not built:** a separate feedback engine |

Everything marked "not built" is ours to build; no other team is involved.

## How records are cleaned

Every query on `project_task_entity` goes through `metrics/task_records.sql`, so all rules count the same way:

| In the data | What we do |
|---|---|
| An edited record is stored twice until ClickHouse merges it | Only the newest version counts |
| One visit has a row per product | Count visits (`task_id`), not rows |
| `individual_id` is empty when the person wasn't found | Use the beneficiary, then the task |
| A refusal is `BENEFICIARY_REFUSED`, or `ADMINISTRATION_FAILED` with the reason `REFUSED` | Count both |
| Earlier rounds under the same campaign number | Only records from `startDate` on count |

## Campaign settings

Optional keys in the campaign file. A wrong value stops the run with a clear error.

| Key | Default | What it does |
|---|---|---|
| `carreLevel` | 5 | The boundary level of a carré, 1 to 9. In the AZT data level 5 is the health facility and level 6 the community |
| `vaccinatedStatuses` | `ADMINISTRATION_SUCCESS`, `VISITED` | The statuses that mean vaccinated. The app saves `VISITED` only from its redose form, with a product and a quantity, so the child was given a dose. The AZT dashboard counts it as **not** treated; check a few AZT records before following it |
| `maxGpsAccuracyMetres` | 50 | A GPS reading worse than this counts as no GPS |

## Assumptions to check on real data

Table and column names match the pipeline's definitions, and the queries were run on tables filled by the pipeline's own views from made-up records. Not yet run on the real database.

- One unit of stock is one vial of `dosesPerVial` doses. No unit is stored with stock, so check the product. In the bednet and SMC flows, one unit delivered takes one unit off the stock, so `dosesPerVial` should be 1 there.
- R06 reads stock records. The app's polio flow saves vials issued and returned as user actions (`POLIO_STOCK_ISSUED`, `POLIO_STOCK_RETURNED`), not as stock, so R06 finds nothing for teams that use it.
- Targets exist at the carré's level. If they exist only for the facility, R05 returns nothing, and R01 covers only carrés that already have a record.
- `task_dates` is the UTC day of a record's last edit, as in the dashboards. A record edited on a later day moves to that day.
- The summary tables are refreshed by the pipeline before the run. R01, R05, R06, R08 and R09 read them.
- `synced_hour` is a whole hour, so R09 is exact to the hour only.
- If most `location_accuracy` values are 0, the GPS accuracy filter does little.
- Delivery records carry the household's saved GPS, not a new reading at vaccination. That is fine for house-to-house delivery.
- Planned coverage is a straight line: campaign day divided by total days.
- R10 counts entries from `project_task_entity`, not `dm_suspected_fraud` as in the brief, so that `entriesPerMinute` takes effect.

## Tests

They drop and recreate tables. Use throwaway databases only. `tests/tables.sql` holds the pipeline's real table definitions, so a wrong column or type fails a test.

```bash
docker run -d --rm --name nba-ch -p 127.0.0.1:18123:8123 -e CLICKHOUSE_PASSWORD=test clickhouse/clickhouse-server:latest-alpine
docker run -d --rm --name nba-pg -p 127.0.0.1:15432:5432 -e POSTGRES_PASSWORD=test postgres:16-alpine
export CLICKHOUSE_URL=http://localhost:18123 CLICKHOUSE_PASSWORD=test
export INSIGHTS_DATABASE_URL=postgresql://postgres:test@localhost:15432/postgres
python -m unittest tests.test_engine
```
