# recommendation-engine/ (Supervisor Next Best Action, v2)

Read on 2026-12-22 from `origin/the-daily-dozen` (merge `feffbee`). Code reading only, nothing run. "(inferred)" marks deductions.
Paths below are inside `recommendation-engine/`.

## What it is
Python CLI + small FastAPI service. Per campaign day: read campaign data from ClickHouse, apply fixed rules with MDMS-held parameters, penalise plans from past feedback, optionally let Claude reword/add, store a ranked list per **health facility supervisor**, publish to Kafka, serve the app, collect decisions.

```
ClickHouse (source, read-only) -> facts.load -> evaluate.signals/actions <- MDMS rules, Postgres nba.penalty_input, previous run
   -> [ai.answer per listed facility] -> ClickHouse (results db, views -> Superset) -> publish (Kafka) -> app_api consumer -> Postgres -> app
app -> POST /nba/v1/decisions -> nba.decision -> next day's penalty + AI facts
MDMS <- autofill (Kafka campaign topics: copies the type's default rules per campaign)
```

## Files
| File | Role |
|---|---|
| `engine/run.py` | CLI `--campaign --from --to` (+ `--rules --as-of-time --ai-model --ai-facility --max-calls`); `run_day` orchestrates |
| `engine/facts.py`, `engine/sql/*.sql` (12) | ClickHouse HTTP client, `lit()` escaping, extract (3 parallel queries, retry on concurrency limit) |
| `engine/evaluate.py` | signals, cause-based plan choice, severity, grouping, ranking, AI fact sheet, rule summary |
| `engine/score.py`, `engine/feedback.py` | priority/plan score; suitability from decisions; text scrubbing |
| `engine/ai.py` | prompt, JSON schema, fact checker, one retry, answer cache |
| `engine/ruleset.py`, `engine/mdms.py`, `engine/autofill.py` | rule validation, MDMS client, per-campaign rule copies |
| `engine/store.py`, `engine/publish.py`, `engine/app_api.py` | ClickHouse results, Kafka, REST + consumer + decisions |
| `engine/clickhouse_tables.sql`, `engine/postgres_tables.sql` | DDL, applied by `Results.setup()` / `app_api.setup()` |
| `mdms/rules/azt-default.json`, `mdms/HCM.NBA_RULES.schema.json`, `mdms/load_rules.py` | only rule data: AZT default |
| `tests/` (4 files + conftest) | see Tests |

## Rule record (MDMS `HCM.NBA_RULES`, key `code` = `<campaignType>.<campaignNumber|DEFAULT>`)
MDMS schema only requires `code`, `additionalProperties: true`; the real contract is `ruleset.check` (`ruleset.py:53-107`).
- Top: `tenantId, version, timezone, targetType, ageMonths[2], status{given,notGiven,excluded,notRefusalReasons}, penalty{...11 keys}, groupAbove, maxAiSuggestions, rules[]`; campaign copies add `startDate, plannedDays, previousRounds`.
- `rules[]`: **exactly the 13 hard-coded ruleIds, all present** (`ruleset.py:11-26`): TEAMS_NOT_SYNCED, COVERAGE_BELOW_PLAN, NO_DELIVERIES, MISSED_CHILDREN, REFUSALS_TODAY, REFUSALS_TO_DATE, REPEAT_DELIVERIES, MANY_ENTRIES_PER_MINUTE, OUTSIDE_ASSIGNED_AREA, LATE_FIRST_DELIVERY, LATE_SYNC, STOCK_RECON_GAP, STOCK_WASTAGE.
- Per rule: `enabled, severity, levels[{severity,when}], params` (fixed key set per rule), `issue, groupIssue, detail, planOfAction, effect 0..1, teamHours, plansByCause[{id,when,planOfAction,effect,teamHours}], lowerWhenTargetMet, lowerWhenCommon, name, changeNote`. Unknown keys rejected.
- `when` = AND of `<fact>_min` / `<fact>_max` over that rule's whitelisted facts. Templates may use only whitelisted `{placeholders}`.
- **Free-form:** only the message texts. A new rule, metric, operator or data source needs Python + SQL. There are no free jsonb factors.
- Editing by the campaign manager = editing the MDMS record; no UI here.

## Scoring
- priority = severity weight x size (times over limit, max 2) x days-in-a-row factor, cap 100 (`score.py`).
- plan score = group priority x effect - teamHour x teamHours - penalty.
- penalty = suitability weight x (1 - suitability) + shown-again + wrong-time (last two skipped for critical).
- Rank: TEAMS_NOT_SYNCED first, then severity, score, priority, children, streak, rule order (`evaluate.py:249`). **No top-N cap.**
- A day within the last 24-48h counts as live/partial (`run.py:20-22`): coverage rules judged up to yesterday, only where enough teams synced.

## Data stores
**ClickHouse source (read, env `CH_*`):** `project_entity` (facility = `boundary_code`, target, start), `project_task_entity`, `project_beneficiary_entity`, `household_member_entity`, `stock_entity`, `stock_reconciliation_entity`, `boundary_hierarchy_localization_dim`.
**ClickHouse results (write, env `OUT_CH_*`, db `OUT_CH_NBA_DB` default `nba`):** `run`, `recommendation`, `rule_check`, `signal`, `facility_day`, `ai_answer`; views `latest_run`, `action_list` (Superset + Kafka), `facility_list`. Append-only, newest successful run wins. `previous()` / `shown()` read them back for streaks and repeats.
**Postgres (`NBA_PG`, schema `nba`):** `facility_day` (summary, facts jsonb), `recommendation` (`is_current`), `decision` (append-only by trigger, CHECK constraints), view `penalty_input` (newest decision, else NO_RESPONSE; `solved_next_day`).
**Kafka:** produces/consumes `NBA_TOPIC` (default `nba-recommendations`, compacted, 3 partitions, key `campaign|day|facility`, full list incl. empty; consumer group `NBA_GROUP`). Autofill consumes `save-project-campaign-details`, `update-project-campaign-details`. No persister involved.

## API (`app_api.py`, default bind 127.0.0.1:8095)
- `GET /health`: messages read, last error text.
- `GET /nba/v1/recommendations?campaignNumber&day&facility`: summary, facts, ranked rows with latest decision.
- `POST /nba/v1/decisions`: batch; `decisionId` (idempotent), `recommendationId`, `ACCEPTED|CHANGED|REJECTED`, `shownAction`, `finalAction`, `reasonCode`, `reason`, `decidedAt`.
- Auth: DIGIT `USER_URL/user/_details`.
- No caller elsewhere in the repo (grep for `nba/v1`, topic, schema code): no app or web UI yet.

## AI step (`ai.py`)
- Runs only with `--ai-model` (`claude-haiku-5-5|sonnet-5-6|opus-5-6`), only for `--ai-facility` codes listed, at most `--max-calls` (default 3) across the whole command; skipped if no critical/high/medium issue. In practice a demo switch.
- Input: one facility fact sheet (counts, coverage, boundary codes, "Team A" labels, standard actions, suitability, `past_feedback`). Output (json_schema): `summary`, one `actions[]` per non-low rank, `suggestions[]` (max `maxAiSuggestions`). `effort: low`, `max_tokens 8000`.
- Cannot re-rank, change severity or generate SQL.
- Validation (`ai.py:69-95`): ranks match; every number, area code, team label, unit present in the sheet; non-empty. One retry, then rule text stays. Cached by (sheet hash, model, prompt version).
- **API exceptions are not caught**: timeout/429/no key raises through `run_day` and fails the whole run (`run.py:47-55`). Only bad answers fall back.

## Feedback loop
- Reason codes: UNSUITABLE_ACTION, NO_RESOURCES, WRONG_TIME, INACCURATE_EVIDENCE, ALREADY_DONE, DUPLICATE, OUTSIDE_RESPONSIBILITY, OTHER_PRIORITY, OTHER. A code is mandatory for CHANGED/REJECTED; text only for OTHER; `finalAction` for CHANGED.
- Only UNSUITABLE_ACTION lowers suitability (rejected 1.0, changed 0.5; same facility 1, same LGA 2/3, other 1/3). NO_RESOURCES drops the plan for a day; WRONG_TIME costs points for a day.
- Plan id = id + hash of its text, so rewriting a plan resets its penalty.
- AI gets per rule: decision and reason counts, "followed and gone next day", up to `examplesForAi` scrubbed examples. No LLM summarisation.
- Feedback never changes rules, severity or priority. Nothing suggests rule changes.

## Other defects seen (by reading, not reproduced)
- Source SQL does not filter by **campaign or project type** (`sql/tasks.sql:13`, `sql/targets.sql:2-5`, `sql/projects.sql`): concurrent campaigns of one tenant mix (inferred from SQL).
- A malformed Kafka message is retried forever and blocks the consumer (`app_api.py:62-73`).
- `solved_next_day` can be true just because the next day's rule was not judged (teams unsynced) or was switched off (`postgres_tables.sql:42-44`), inflating "problem gone".
- Autofill writes rules only to a local MDMS (`mdms.py:38-40`); with `HCM_BASE_URL` login it raises `PermissionError`, which `autofill.main` does not catch.
- Autofill commits the offset even when a campaign failed validation, so it is not retried (`autofill.py:69-71`).
- Re-runs that regroup areas/teams create new recommendation ids, so an earlier decision does not show on the new row (inferred, `store.py:19-22`).
- `ruleset.check` does not validate `latest_start`, `timezone`, `status`, `groupAbove`, `maxAiSuggestions`.

## Scheduling and deployment
No DAG, cron, Dockerfile, Helm chart or CI. `run.py` requires explicit dates; README suggests an external job every 30 minutes in the evening. `autofill` and `app_api` are long-running processes.

## Tests
pytest: `test_rules.py` (rules, scoring, fact sheet, escaping), `test_ai.py` (checker, retry, cache, fallback), `test_autofill.py` (fake MDMS), `test_flow.py` (engine to decision to next day, optional real Kafka). Uses in-process `chdb`; needs `NBA_PG`, and `KAFKA_BOOTSTRAP` for one test. `facts.load` is stubbed, so **the source SQL is untested**. No test for AI API errors.

## Versus `health-campaign-services/utilities/airflow-dags/dags/supervisor_nba` (older)
Two independent implementations of the same feature; no shared code, different MDMS schemas, tables and topics.
| | recommendation-engine | supervisor_nba DAG |
|---|---|---|
| Completeness | end to end, SQL included, tests | missing extract SQL files, no tests |
| Schedule | none | Airflow, 17:00 IST (`supervisor_nba_daily.py:55`) |
| Rules | 13 coded rules, rich params/plans | generic metric/operator/threshold records, any boundary level |
| Output | ClickHouse + Postgres copy | Postgres (direct or persister) |
| Levels | facility only | facility and above (roll-ups) |
| Feedback / API | yes / yes | no / no |
| AI | per facility, validated, retried | optional wording |
Recommendation (judgement): build on this one; borrow the old DAG's scheduling and level roll-ups.

## Fit with the planned design
| # | Item | Rating | Evidence |
|---|---|---|---|
| 1 | Data synced ~17:00-17:30 | partial | Sync is external; engine handles late data with as-of/partial logic (`run.py:20-22`, `facts.py:63`, `sql/team_sync.sql`). No 17:30 freeze or trigger |
| 2 | DAG runs, updates dashboards | partial | No DAG here; manual CLI (`run.py:63`). Results land in ClickHouse views. Old DAG `supervisor_nba_daily.py:55` runs the other engine |
| 3 | Dynamic ruleset per campaign type, predefined factors | partial | Per type/campaign records (`mdms.py:1-5`, `autofill.py:29-52`); fixed 13 rules and params (`ruleset.py:11-26,105`); only AZT data |
| 4 | Superset KPI dashboard | missing | Only backing views (`clickhouse_tables.sql:38-47`); no dashboard or chart export |
| 5 | ClickHouse under Superset | partial | Results written to ClickHouse (`store.py:69-83`); Superset connection/dataset not configured here |
| 6 | jsonb factors + LLM generates and runs SQL | missing | SQL is fixed files (`ruleset.py:1`, `facts.py:58-77`); unknown keys rejected (`ruleset.py:76-77`); AI only rewrites a fact sheet (`ai.py:20-51`) |
| 7 | Two personas | partial | Facility supervisor only (`ai.py:20`, `app_api.py:120`). Manager only edits MDMS; no manager view or list (`app_api.py:99-112`) |
| 8 | Top ~10 next-day actions per persona | partial | Ranked list per facility, no cap (`evaluate.py:249-252`); none for manager; AI only for listed facilities (`run.py:47`) |
| 9 | Approve/discard, optional reasoning | partial | API exists (`app_api.py:131-163`) but reason code is mandatory on change/reject (`postgres_tables.sql`, decision CHECKs); no app UI |
| 10 | Feedback in Postgres with insight | exists | `nba.decision` references `nba.recommendation` (`postgres_tables.sql:7-32`) |
| 11 | Summarised feedback as context | exists | Counts + examples in fact sheet (`feedback.py:50-61`, `evaluate.py:263`); deterministic, not an LLM summary; AI must be on |
| 12 | Suggest ruleset changes to manager | missing | Feedback only picks plans (`score.py:44-60`); nothing aggregates discards for the manager |

Main gaps, in order: 6 (LLM SQL over free-form factors; if built, needs a read-only ClickHouse user, table allow-list, forced tenant/campaign filter and query limits), 12, manager persona (7/8), scheduling (2), dashboard (4) and app UI (9).
