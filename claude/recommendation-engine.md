# recommendation-engine/ (Supervisor Next Best Action, v2)

Read on 2026-12-22 from `origin/the-daily-dozen` (merge `feffbee`), by code reading. The API, rule version, tables and feedback parts were updated on 2026-12-23 together with the code. "(inferred)" marks deductions.
Paths below are inside `recommendation-engine/`.

## What it is
Python CLI + small FastAPI service. Per campaign day: read campaign data from ClickHouse, apply fixed rules with MDMS-held parameters, penalise plans from past feedback, optionally let Claude reword/add, store a ranked list per **health facility supervisor** in Postgres, serve the app, collect decisions.

```
ClickHouse (source, read-only) -> facts.load -> evaluate.signals/actions <- MDMS rules, Postgres nba.penalty_input, previous run
   -> Postgres (only store of our results) -> [ai.answer per chosen facility -> store.save_ai] -> Superset (views) and app_api -> app
app -> POST /insights/v1/decision/_create, /insights/v1/suggestion/_create -> nba.decision, nba.suggestion -> next day's penalty + AI facts
nba.decision -> [learn.py, --learn-model] -> campaign's own MDMS record; suggestions for the type's default -> dashboard
MDMS <- autofill (Kafka campaign topics: copies the type's default rules per campaign)
```

## Files
| File | Role |
|---|---|
| `engine/run.py` | CLI `--campaign --from --to` (+ `--rules --as-of-time --ai-model --ai-top --ai-facility --max-calls`); `run_day` orchestrates: list first, then `ai_texts` |
| `engine/daily.py`, `engine/campaigns.py` | service that starts `engine.run` at set times for every HCM campaign running today; rules of a campaign: its own record, else the default of its type (in memory, `rules_source` = `mdms default`) |
| `engine/facts.py`, `engine/sql/*.sql` (14) | ClickHouse HTTP client, `lit()` escaping, extract (3 parallel queries, retry on concurrency limit) |
| `engine/evaluate.py` | signals, cause-based plan choice, severity, grouping, ranking, AI fact sheet, rule summary |
| `engine/score.py`, `engine/feedback.py` | priority/plan score; suitability from decisions; text scrubbing |
| `engine/ai.py` | prompt, JSON schema, fact checker, one retry, answer cache |
| `engine/wording.py` | checks on the sentence, for `ai.py` and `learn.py`: medical advice, blame, "nothing to do", links, a number given to the wrong team, one team in two places |
| `engine/ruleset.py`, `engine/mdms.py`, `engine/autofill.py` | rule validation, MDMS client, per-campaign rule copies |
| `engine/store.py`, `engine/app_api.py`, `engine/brief.py` | Postgres reads and writes; the three app calls; the list in the shape the app reads |
| `engine/learn.py` | One AI call per campaign and day: feedback changes the campaign's rules inside fixed limits, and suggests changes to the default rules |
| `engine/postgres_tables.sql` | DDL with the Superset views, applied by `store.setup()` |
| `mdms/rules/*-default.json`, `mdms/HCM.NBA_RULES.schema.json`, `mdms/load_rules.py` | default rules of the console's 4 campaign types: AZT, MR-DN (SMC), Bednet, POLIO. Limits from past campaigns (POLIO: taken from AZT) |
| `tests/` | see Tests |

## Rule record (MDMS `HCM.NBA_RULES`, key `code` = `<campaignType>.<campaignNumber|DEFAULT>`)
MDMS schema only requires `code`, `additionalProperties: true`; the real contract is `ruleset.check` (`ruleset.py:53-107`).
- Top: `tenantId, version, timezone, targetType, ageMonths[2], status{given,notGiven,excluded,notRefusalReasons,laterDoses?}, penalty{...11 keys}, groupAbove, maxAiSuggestions, rules[]`; campaign copies add `startDate, plannedDays, previousRounds`.
- `rules[]`: **exactly the 13 hard-coded ruleIds, all present** (`ruleset.py:11-26`): TEAMS_NOT_SYNCED, COVERAGE_BELOW_PLAN, NO_DELIVERIES, MISSED_CHILDREN, REFUSALS_TODAY, REFUSALS_TO_DATE, REPEAT_DELIVERIES, MANY_ENTRIES_PER_MINUTE, OUTSIDE_ASSIGNED_AREA, LATE_FIRST_DELIVERY, LATE_SYNC, STOCK_RECON_GAP, STOCK_WASTAGE.
- Per rule: `version` (whole number from 1, raised at every change of that rule), `enabled, severity, levels[{severity,when}], params` (fixed key set per rule), `issue, groupIssue, detail, planOfAction, effect 0..1, teamHours, plansByCause[{id,when,planOfAction,effect,teamHours}], lowerWhenTargetMet, lowerWhenCommon, name, changeNote`. Unknown keys rejected.
- `status.laterDoses` (optional): records that are not visits, left out in `sql/tasks.sql`. SMC saves the doses for day 2 and 3 as `DELIVERED` together with dose 1.
- `when` = AND of `<fact>_min` / `<fact>_max` over that rule's whitelisted facts. Templates may use only whitelisted `{placeholders}`.
- **Free-form:** only the message texts. A new rule, metric, operator or data source needs Python + SQL. There are no free jsonb factors.
- Editing by the campaign manager = editing the MDMS record; no UI here.

## Scoring
- priority = importance (weight of the rule's `severity`) x size (times over limit, max 2) x days-in-a-row factor, cap 100 (`score.py`). A `levels` match is a minimum (`at_least`), it does not replace the importance.
- severity of a row = highest severity whose weight the priority reaches (`score.severity`). So a row can be more or less severe than its rule.
- `score.UNUSUAL`: the four rules about how a team works fire only over the limit AND above mean + 2 standard deviations of all teams of the campaign that day; under 30 teams only the limit. Over the limit but usual = not in the list, and not "solved" either (`evaluate.checked`).
- plan score = group priority x effect - teamHour x teamHours - penalty.
- penalty = suitability weight x (1 - suitability) + shown-again + wrong-time (last two skipped for critical).
- Rank: TEAMS_NOT_SYNCED first, then severity, score, priority, children, streak, rule order (`evaluate.py:249`). **No top-N cap.**
- A day within the last 24-48h counts as live/partial (`run.py:20-22`): coverage rules judged up to yesterday, only where enough teams synced.

## Data stores
**ClickHouse source (read, env `CH_*`):** `project_entity` (facility = `boundary_code`, target, start), `project_task_entity`, `project_beneficiary_entity`, `household_member_entity`, `stock_entity`, `stock_reconciliation_entity`, `boundary_hierarchy_localization_dim`.
**Postgres (`NBA_PG`, schema `nba`), the only store of our results:** `run` (rules used, status, error), `signal` (read back for streaks), `facility_day` (summary, facts, AI fact sheet), `recommendation` (`is_current`, `rule_limit` = the limit in words, `team_names` = login name of the one worker, text, empty when the row is not about one worker; both used by the app list and Superset), `ai_answer` (cache), `decision` (accept or reject, once per supervisor, rule and rule version), `suggestion` (both append-only by trigger), `rule_change`, `rule_suggestion`; views `penalty_input` (one row per answer, else NO_RESPONSE; `solved_next_day`), `action_list` (`Limit`, `status` new / repeated / solved; solved is worked out in the view, no row is saved) and `facility_list` (Superset). One run saves the whole day in one transaction; the AI's texts follow, one transaction per facility. In `penalty_input` `team_names` is a list: all names that the texts may have, so they can be hidden from the AI.
**Kafka:** not used for the list. Autofill consumes `save-project-campaign-details`, `update-project-campaign-details`. No persister involved.

## API (`app_api.py`, default bind 127.0.0.1:8095)
- `GET /health`: UP when Postgres answers.
- Follows `insights-engine/docs/APP_API_CONTRACT.md` (a test compares with its example). Reads and writes schema `nba`, so that answers reach the penalty and the AI.
- `POST /insights/v1/_search`: `campaignNumber`, `boundaryCode` (facility or one community); the newest day's cards. Most severe card first (`brief.py`). A card can hold more than one rule, each with its own `evidence`, `action` and `decision` (this supervisor's own answer). `team`: login name of one worker (`sql/teams.sql`), or the `TM-` code of the Superset dashboards where the source keeps the login encrypted, as in all kb data. `campaignDay` null: list not ready.
- `POST /insights/v1/decision/_create`: `insightId`, `ACCEPTED|REJECTED`, `reason` and/or `reasonCode`. Once per supervisor, rule and rule version, or once per card when the AI wrote the action (`ASKED` in `app_api.py`); the same answer again is 200, another one 409. Answers to an AI text go to the AI only, not to the penalty or `learn.py`.
- `POST /insights/v1/suggestion/_create`: `insightId`, `suggestion`, optional `id`; only after the answer.
- Access: a role that may call this API (`engine/access.py`: the gateway's list in MDMS, exact address and role; only `HEALTH_FACILITY_SUPERVISOR` while the API is not in the list), and the boundary must be in a project of this campaign assigned to the login. The service asks HCM with its own login (`HCM_USERNAME`), because a supervisor may not call `/user/_details` or the staff search (401). If HCM has no project with this campaign number (older projects have a number each), the project's campaign type is compared instead. No setting switches this off for a DIGIT login; only laptop mode (`NBA_LOCAL=1` and no `HCM_BASE_URL`) has no check.
- No caller elsewhere in the repo (grep for `insights/v1`, schema code): no app or web UI yet.

## AI step (`ai.py`)
- Runs only with `--ai-model` (`claude-haiku-5-5|sonnet-5-6|opus-5-6`), for the `--ai-top N` most urgent facilities and the `--ai-facility` codes, at most `--max-calls` (default 3) across the whole command; skipped if no critical/high/medium issue.
- Saved answers are used before the list is saved, new calls come after it. Two calls in a row without any answer stop the rest. What is missing goes to `nba.run.error`; the status stays `success`.
- Input: one facility fact sheet (counts, coverage, boundary codes, "Team A" labels, standard actions, suitability, `past_feedback`). Output (json_schema): `summary`, one `actions[]` per non-low rank, `suggestions[]` (max `maxAiSuggestions`). `effort: low`, `max_tokens 8000`.
- Cannot re-rank, change severity or generate SQL.
- Validation (`ai.problems`): ranks match; every number, area code, team label, unit present in the sheet; not empty, not too long; and the patterns of `wording.py`. One retry, then rule text stays. Cached by (sheet hash, model, prompt version).
- A timeout, 429 or refused key counts as "no answer": the rule text stays and the next run asks again (`ai.call`).

## Feedback loop
- Reason codes: UNSUITABLE_ACTION, NO_RESOURCES, WRONG_TIME, INACCURATE_EVIDENCE, ALREADY_DONE, DUPLICATE, OUTSIDE_RESPONSIBILITY, OTHER_PRIORITY, OTHER. A rejection needs a code or own words; OTHER needs own words. A suggestion is a separate row.
- Only codes count for the penalty, own words reach the AI only. Only UNSUITABLE_ACTION lowers suitability (same facility 1, same LGA 2/3, other 1/3). NO_RESOURCES drops the plan for a day; WRONG_TIME costs points for a day.
- Plan id = id + hash of its text, so rewriting a plan resets its penalty.
- AI gets per rule: decision and reason counts, "followed and gone next day", up to `examplesForAi` scrubbed examples. No LLM summarisation.
- `score.py`/`feedback.py` never change rules, severity or priority. `learn.py` changes the campaign's own rules (severity by one step, plan texts; never `critical`, a limit, on/off, a value the manager wrote, or a lower severity for `REPEAT_DELIVERIES`) and raises that rule's `version`, so supervisors are asked again; the console shows them filled in and the manager can change them and logs each change in `nba.rule_change`. Default rules only get a row in `nba.rule_suggestion`; the campaign manager decides.

## Other defects seen (by reading, not reproduced)
- Autofill writes rules only to a local MDMS (`mdms.py:38-40`); with `HCM_BASE_URL` login it raises `PermissionError`, which `autofill.main` does not catch.
- Autofill commits the offset even when a campaign failed validation, so it is not retried (`autofill.py:69-71`).
- Re-runs that regroup areas/teams create new recommendation ids, so an earlier decision does not show on the new row (inferred, `store.rec_id`).
- `ruleset.check` does not validate `latest_start`, `timezone`, `status`, `groupAbove`, `maxAiSuggestions`.

## Scheduling and deployment
`python -m engine.daily` starts it every evening (`--at`, clock `NBA_TIMEZONE`), as a service beside `app_api`; no Airflow job runs it. Keep `supervisor_next_best_action_daily` paused for the same campaigns. CI: `.github/workflows/recommendation-engine.yml` (ruff, pytest, tests of `utilities/airflow-dags`, pip-audit, gitleaks, CodeQL). No Dockerfile or Helm chart. `run.py` requires explicit dates. `daily`, `autofill` and `app_api` are long-running processes.

## Tests
pytest: `test_daily.py` (start times, one broken campaign, HCM down), `test_campaigns.py` (which campaigns run on a day, whose rules they use), `test_rules.py` (rules, fact sheet, escaping), `test_score.py` (priority, penalty, feedback), `test_severity.py` (severity formula), `test_unusual.py` (teams over the limit that are also unusual), `test_app_login.py` (who may use the app service), `test_team_names.py` (the supervisor reads login names, the AI never does), `test_brief.py` (the list for the app has the contract's fields), `test_action_list.py` (limit, and new / repeated / solved for Superset), `test_mdms.py`, `test_load_rules.py`, `test_run_command.py` (days and AI limit of the job), `test_ai.py` (checker, retry, cache, fallback), `test_wording.py` (texts that must not be shown, and good ones that must), `test_ai_run.py` (list first, AI after it), `test_repeats.py` (days in a row, two products), `test_one_worker.py` (one row and one name per worker), `test_learn_limits.py`, `test_autofill.py` (fake MDMS), `test_flow.py` (engine to decision to next day). Needs `NBA_PG`. `test_insights_job.py`: the DAG's rows through the app list, Superset view and penalty. `test_learn.py` covers rule changes and suggestions, `test_facts.py` runs the source SQL on made-up tables (in-process `chdb`) with three campaigns in one place. `test_same_day_again.py` (the same day twice adds no rows, a changed limit gives new rows with the new version). `tests/local_postgres.py` starts a Postgres from pip for the `run` block of `SUBMISSION.md`, also where the user has no account.

## Versus `health-campaign-services/insights-engine` + DAG `supervisor_next_best_action_daily`
Two implementations of the same feature with different rules and MDMS schemas. **Both save into the `nba` tables**, so the app, Superset and the penalty read either one. Only one may run a campaign: `Results.save` here replaces the day's rows.
| | recommendation-engine | insights-engine + DAG |
|---|---|---|
| Completeness | end to end, SQL included, tests | end to end, tests; 4 of 12 metric SQL files not yet checked against the real columns |
| Schedule | none (manual CLI) | Airflow DAG `supervisor_next_best_action_daily`: hourly, each campaign before its own meeting time |
| Rules | 13 coded rules, rich params/plans | MDMS `HCM-INSIGHTS.Ruleset`: rule = metric, operator, threshold, params, preconditions; metric = one SQL file |
| Subjects | health facility | BOUNDARY (carré) or TEAM; level codes one to nine saved per insight |
| Output | Postgres, `nba` tables | the same tables, insert-only |
| Feedback / API | yes / yes | through this engine's app service; its answers reach `nba.penalty_input`, but its own ranking has no penalty |
| AI | per facility, validated, retried | none |
| Tests | yes | `insights-engine/tests/test_engine.py` (needs ClickHouse), and `tests/test_insights_job.py` here |
Not compared here: which is more complete on real data (neither was run). Judgement: keep one engine; the DAG already supplies scheduling.

## Versus `health-campaign-services/insights-engine` (Jatin's rule set and app contract, 23 Dec)
The app calls follow its contract (see API). The rule sets are still two different records; which one the console saves is **not decided**.

| | insights-engine | recommendation-engine |
|---|---|---|
| MDMS record | `HCM-INSIGHTS.Ruleset`, one per campaign, id = campaign number | `HCM.NBA_RULES`, `<type>.<campaignNumber>` and `<type>.DEFAULT` |
| Rules | the brief's 12 (R01-R12) | 13 |
| Limit of a rule | one `condition`: metric, operator, threshold | named `params`, mostly a count and a share together |
| Severity | fixed per rule, capital letters | worked out: importance x size x days, at least the one from `levels` |
| Action | one text | `planOfAction`, `plansByCause`, `effect`, `teamHours` for the plan score |
| Version | per rule | per rule (same since 23 Dec) |

| Theirs | Ours | Limit theirs / ours (AZT) |
|---|---|---|
| R01 | NO_DELIVERIES | none today / no visit yet or none today in a community where 100 or more children are expected, while the facility gave 20 or more |
| R02 | none | planned zones: no data in the sandbox |
| R03 | REFUSALS_TODAY | 10 / 2 |
| R04 | REFUSALS_TO_DATE | 15 / 3 |
| R05 | COVERAGE_BELOW_PLAN | 15 points behind / below 70% of the planned pace |
| R06 | STOCK_WASTAGE | 25% / 10% and 100 units |
| R07 | none | planned blocks: no data in the sandbox |
| R08 | MISSED_CHILDREN | 30 / 30 and 10% |
| R09 | LATE_SYNC | first sync from 15:00 / half of the records later than 24 hours |
| R10 | MANY_ENTRIES_PER_MINUTE | 1 such minute / 5 such minutes |
| R11 | OUTSIDE_ASSIGNED_AREA | 1 record / 5 and 5% |
| R12 | LATE_FIRST_DELIVERY | after 09:00 / after 13:00 |
| none | TEAMS_NOT_SYNCED, REPEAT_DELIVERIES, STOCK_RECON_GAP | |

## Fit with the planned design
| # | Item | Rating | Evidence |
|---|---|---|---|
| 1 | Data synced ~17:00-17:30 | partial | Sync is external; engine handles late data with as-of/partial logic (`run.py:20-22`, `facts.py:63`, `sql/team_sync.sql`). No 17:30 freeze or trigger |
| 2 | Daily run, updates dashboards | exists | `engine/daily.py` starts every evening for each campaign that runs today (service `nbadaily`, without AI). DAG `supervisor_next_best_action_daily` runs the other engine (`insights-engine`); only one of them per campaign |
| 3 | Dynamic ruleset per campaign type, predefined factors | partial | Per type/campaign records (`mdms.py:1-5`, `autofill.py:29-52`); fixed 13 rules and params (`ruleset.py:11-26,105`); default rules for AZT, SMC, bed nets and polio |
| 4 | Superset KPI dashboard | exists | Three tables on the AZT dashboards (`superset-dashboards/azt_supervisor_eod/nba_sql/`), set to one campaign |
| 5 | ClickHouse under Superset | changed | Postgres is the only place where results are written (decided 23 Dec). DAG `nba_to_bronze` copies the tables to the team's ClickHouse, and Superset reads the copy |
| 6 | jsonb factors + LLM generates and runs SQL | missing | SQL is fixed files (`ruleset.py:1`, `facts.py:58-77`); unknown keys rejected (`ruleset.py:76-77`); AI only rewrites a fact sheet (`ai.py:20-51`) |
| 7 | Two personas | partial | Facility supervisor only (`ai.py:20`, `app_api.py`). Manager only edits MDMS; no manager view or list |
| 8 | Top ~10 next-day actions per persona | partial | Ranked list per facility, no cap (`evaluate.py:249-252`); none for manager; AI only for listed facilities (`run.py:47`) |
| 9 | Approve/discard, optional reasoning | partial | API exists (`app_api.py`) but a reason is mandatory on reject (`postgres_tables.sql`, decision CHECKs); the page in the field app is connected (`claude/field-worker-app.md`) |
| 10 | Feedback in Postgres with insight | exists | `nba.decision` references `nba.recommendation` (`postgres_tables.sql:7-32`) |
| 11 | Summarised feedback as context | exists | Counts + examples in fact sheet (`feedback.py:50-61`, `evaluate.py:263`); deterministic, not an LLM summary; AI must be on |
| 12 | Suggest ruleset changes to manager | exists | `learn.py`: suggestions for the default rules in `nba.rule_suggestion`; no chart for them in the repo yet |

Main gaps, in order: 6 (LLM SQL over free-form factors; if built, needs a read-only ClickHouse user, table allow-list, forced tenant/campaign filter and query limits), manager persona (7/8), AI and rule changes in the daily run (2, 11, 12: off on the server), dashboard for every campaign (4). Next steps: `SUBMISSION.md`.
