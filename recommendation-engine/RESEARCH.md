# Research: rules, daily run and AI layer

> **Do not take tasks from this file.** It is a dated record of how the code worked at commit `eb9a06e7` on 23 December 2026. The current task list and open decisions are in [IMPROVEMENT.md](IMPROVEMENT.md); they replace sections 11 and 12 here.
>
> Out of date since then:
> - **Which engine runs.** Only `recommendation-engine` makes the lists now (decision log, lines 444 to 446 at commit `062bcf6e`, USER). Everything here about choosing an engine, and about repairing "the daily job" (the old Airflow job), is replaced by its own daily service, `engine/daily.py`.
> - **The app page.** Since pull request #313 it is connected to the service in code; it no longer keeps answers only in memory.
> - **How severity is worked out.** It is now importance x size x days in a row.

This document describes the code on **23 December 2026**, branch `the-daily-dozen`, commit `eb9a06e7`. The first version described commit `c8ba02e0` plus uncommitted edits. Many findings were fixed since then: section 1.1 lists them with their commits.

Nothing here is a decision. All advice is a **proposal by Claude** until the team decides.

## 1. Short summary

There are **two engines that do not share rules**. They now save in the same tables, so only one of them may run for a campaign: the recommendation engine replaces the rows of the day.

| | Daily job (Airflow) | Recommendation engine |
|---|---|---|
| Started by | A schedule, every hour | A person, by hand. No schedule |
| Rules | MDMS `HCM-INSIGHTS.Ruleset` | MDMS `HCM.NBA_RULES` |
| Uses AI | No | Yes, but only when asked for on the command line |
| Uses supervisors' answers | No | Yes |
| Saves lists in | `nba.recommendation` | `nba.recommendation` |
| Changed by the Console page | No | Yes |

**Conflict with a team decision.** The decision of 22 December says: feedback is reported to the campaign manager, *who can change the rules* (`insights-engine/docs/HACKATHON_CONTEXT.md:346`, source USER). The code does something else: the AI changes the campaign's rules itself, and the manager is not told (`learn.py:225-234`). The log now says that this question is still open (line 429). The team has to choose (section 12).

The most important open findings:

1. **The scheduled job has no AI, and the part with AI has no schedule.** A rule edited in the Console does not change the scheduled list. The log records this as a USER decision for now (line 423).
2. **The supervisor's app is not connected.** It shows invented sample cards, and answers stay in the phone's memory.
3. **AI rule changes go live without approval, and no screen marks them.** Today this works only against a local MDMS.
4. **Old data can look like a real problem.** The daily job does not check that today's data has arrived.
5. **One campaign with a broken ruleset blocks the list of every other campaign.**
6. **The checks on AI text are better, but still look for patterns, not for truth.** Of 28 bad texts that all passed before, 10 are now refused and 18 still pass.
7. **In a live run the AI is never told which team is free.**

**Verdict on the AI layer.** The design is sound: fixed rules find and rank problems, the AI only words the action, and when the AI fails the standard action stays. The run order and the split of feedback are now right too. The weak parts are untrue sentences that no pattern catches, some facts sent to the AI, and rule changes without approval.

### 1.1 Fixed since the first version

| What was wrong | Now | Commit |
|---|---|---|
| The list was saved only after all AI calls | The list is saved first; AI texts follow per facility | `1796265b` |
| AI calls did not go to the most urgent facility first | Worst severity, then days in a row, then priority. New option `--ai-top` | `1796265b` |
| An AI failure was invisible | `nba.run.error` says how many texts are missing and why. After two silent calls in a row it stops asking | `1796265b` |
| A cut-off answer was saved and never asked again | Not saved, so the next run asks again | `1796265b` |
| Wrong model and price when a backup model answered | The model that answered is recorded, with its price if it is in the list | `1796265b` |
| Rejecting AI wording marked down the rule's own action | AI wording has its own answer on each card, and counts neither in the penalty nor for a rule change | `0e36751b` |
| New AI text could not be answered again | Same change: each AI text is a new question | `0e36751b` |
| Medical advice, blame, links, a wrong team's number, "no action needed", "Teams B and Z" and very long text passed | Refused, when they match a known pattern | `f96040bf` |
| A saved AI answer was not checked again, for example after a new suggestion limit | Checked again at each use | `399059f4` |
| Yesterday's team average was called "today" | `children_per_team_yesterday` in a live run | `899d5591` |
| Learning could overwrite the manager's text, go back and forth, and lower the repeated-dose rule | Refused. One change back is still allowed | `07998d70` |
| On a shared MDMS, learning paid for an AI call and then failed | It stops before the call | `07998d70` |
| A missed run reset "days in a row" | One missed day is bridged, in the recommendation engine only | `02353dc3` |
| A card with two refusal rules showed only the first action | Each rule on a card has its own action and answer | `e12317d4` |
| Teams appeared as part of a login id | Login name, or a `TM-` code where the login is encrypted | `c984afbd`, `fe7d280d` |
| The daily job saved in tables that nothing read | It saves in the `nba` tables | `8303c28c` |
| Clearing a failed task left a wrong log | Each try has its own row in `nba.run` | `8303c28c` |
| The next-best-action cards were not in Superset | Copied to ClickHouse every 5 minutes, with three tables on the AZT dashboards | `a8451d90`, `36e3c5a7` |

## 2. Scope and method

| Label | Meaning |
|---|---|
| **TESTED** | We ran the code, on made-up data |
| **TESTED NOW** | Run again on commit `eb9a06e7`, offline, without a database or a live AI call |
| **READ** | We read the code and did not run that case |
| **OPINION** | Our judgement |

- **TESTED without "NOW" comes from an older version and was not repeated.** For those rows we only read that the code still works the same way.
- **The official brief is missing** from this checkout (`insights-engine/docs/brief/OFFICIAL_BRIEF.md`). We could not check any finding against its words. We used the team's own guideline and decision log.
- **No live AI call was made.** Claude subagents answered the prompts instead. Real models may answer differently.
- The prompts were compared on **six made-up cases, one run each per prompt**. This shows examples, not proof.
- Weak spots of the checks were tested with bad answers written by hand. That shows what *can* pass, not how often an AI would write it.
- Tests on made-up data are not proof on real campaign data.
- The repo's own test suites were not run for this update.

**How files are named here**

| Written as | Full folder |
|---|---|
| `ai.py`, `learn.py` and other bare names | `recommendation-engine/engine/` |
| `dags/…`, `hcm_analytics_deploy/…` | `health-campaign-services/utilities/airflow-dags/` |
| `insights-engine/…` | `health-campaign-services/insights-engine/` |
| `azt_supervisor_eod/…` | `health-campaign-services/utilities/superset-dashboards/` |
| `campaign-manager/…` | `DIGIT-Frontend/health/micro-ui-react19/web/packages/modules/` |
| `lib/…` | `health-campaign-field-worker-app/apps/health_campaign_field_worker_app/` |

## 3. What happens, from start to end

### 3.1 The rules

1. People wrote 13 default rules for each of four campaign types: AZT, MR-DN (SMC), Bednet and Polio. **The AI did not write them.** They are in `recommendation-engine/mdms/rules/`.
2. A person loads them into MDMS with `recommendation-engine/mdms/load_rules.py`. It writes only to a local MDMS.
3. A campaign gets its own copy in one of two ways: the first save on the Console page (`campaign-manager/src/utils/severityRulesetApi.js:37`), or `autofill.py`, which listens for new campaigns (local MDMS only).
4. Rules are saved in **MDMS**, not directly in our Postgres tables. Each run keeps a copy of the rules it used in `nba.run`.

### 3.2 The field data

Field app → sync → HCM Postgres → hourly job `pg_to_bronze` → ClickHouse raw tables → cleaned tables → summary tables. The rules read ClickHouse.

### 3.3 The recommendation engine (started by hand)

`python -m engine.run --campaign … --from … --to …`, with `--ai-model`, `--ai-top`, `--ai-facility` and `--learn-model` as options.

1. Read the campaign's rules (`run.py:116`).
2. If asked: the AI learns from earlier answers and may change the rules (`run.py:121-126`).
3. Read the day's facts from ClickHouse with 14 fixed SQL files (`run.py:41`).
4. Apply the rules and find the problems (`run.py:45`).
5. Read earlier answers of supervisors (`run.py:48`).
6. Give each problem a severity and a priority, and choose the best action (`run.py:53`). These are **plain formulas in `score.py`, not AI**.
7. Make one fact sheet per facility (`run.py:57`).
8. Use AI answers that are already saved for the same facts (`run.py:69`), then **save the whole day in one step** (`run.py:70`).
9. If asked: one new AI call per chosen facility, the most urgent first, each saved on its own (`run.py:75`). The default limit is 3 calls for the whole command (`run.py:110`).
10. If texts are missing, write how many and why in `nba.run` (`run.py:77`). The status stays "success".

The formulas, as they are now:

- priority = severity weight (100 / 60 / 30 / 10) × size (at most 2) × a rise of 10% per extra day (at most 30%), limited to 100
- score of an action = priority × effect − cost of team hours − penalty

This describes existing code. The model is built, but the log still lists it as **in scope but undecided** (`insights-engine/docs/HACKATHON_CONTEXT.md:338`) and should be updated. This document proposes no design for it.

If learning, feedback or AI fails, the list is still made with the rules alone. If there are no delivery records for the day, the run stops with a clear error (`run.py:43`).

### 3.4 The daily job (scheduled)

`discover_campaigns → check_rules → run_engine → run_summary` (`dags/supervisor_next_best_action_daily.py:203-204`).

Every hour it looks for campaigns whose meeting is within two hours. It reads their rules, turns each rule into a query, and saves cards and a run log in the `nba` tables in one step. It makes **no AI call** and does not read supervisors' answers (its penalty is always 0, `dags/supervisor_next_best_action/db_store.py:181`).

### 3.5 Answers and learning

1. The app service has three calls: get the list, accept or reject, and suggest (`app_api.py:142`, `172`, `190`). It checks login, supervisor role and area.
2. A supervisor answers each version of a rule once. When the AI wrote the action, the answer is about that one card (`app_api.py:53`). Answers cannot be changed later.
3. Answers to the rule's own action are used in three ways: the penalty lowers an action that supervisors find unsuitable; the daily AI sees past answers; the learning AI may change a rule. **Answers to an AI text go only to the daily AI.**
4. The learning AI looks at a rule only after **5 answers from 3 facilities**. It makes at most 3 changes a day (`learn.py:20`).

### 3.6 What is connected and what is not

| Link | State | Basis |
|---|---|---|
| Console → `HCM.NBA_RULES` → recommendation engine | Connected; the engine is started by hand | READ |
| Console → rules of the daily job | **Not connected**: different MDMS schema | READ |
| Field data → ClickHouse | Connected, hourly | READ |
| New data → daily job | **Not linked**: the job does not wait for or check the data | READ |
| Daily job → tables that the app service reads | Connected | READ |
| App service → app | Service exists; the app uses sample data (`lib/pages/insights/insights_brief.dart:32`) | READ |
| App answers → Postgres | **Not connected**: kept in memory (`lib/data/insights/insights_repository.dart:197-199`) | READ |
| Cards → Superset | Connected for AZT (`dags/hcm_analytics/nba_to_bronze.py`, `azt_supervisor_eod/nba_sql/`). The tables were added by hand; `build_dashboard.py` still makes its own list with an empty action column (`azt_supervisor_eod/build_dashboard.py:161`) | READ; dashboard not opened |
| AI rule change → manager | **Not connected**: no screen marks it | READ |
| Message to the phone when the list is ready | Does not exist in either flow | READ |

### 3.7 Where everything is stored

| What | Where |
|---|---|
| Rules: default and per campaign | MDMS `HCM.NBA_RULES` |
| Rules of the daily job | MDMS `HCM-INSIGHTS.Ruleset` |
| Field records | HCM Postgres, copied to ClickHouse |
| Cards of both engines | `nba.recommendation` |
| Facility summary and fact sheet; every problem found | `nba.facility_day`; `nba.signal` |
| Run log, with a copy of the rules and missing AI texts | `nba.run` |
| AI answers, with cost and problems | `nba.ai_answer` |
| Supervisor answers and suggestions | `nba.decision`, `nba.suggestion` |
| AI rule changes; ideas for the default rules | `nba.rule_change`; `nba.rule_suggestion` |

The daily job leaves the fact sheet and the facility numbers empty (`dags/supervisor_next_best_action/db_store.py:200`). The older `insights*` tables and views were removed (`4a010d1d`).

## 4. Who can update the rules

| Who | What | Works on a shared MDMS? |
|---|---|---|
| Campaign manager, Console page | Severity, limits, texts, on/off. Rules cannot be added, deleted or renamed | Yes (READ) |
| Learning AI, `learn.py` | Severity by one step, and action texts. Never limits, on/off, "critical", or a value that the manager wrote | No, local only (`mdms.py:42-45`) |
| `autofill.py` | Makes the campaign copy, fills dates and earlier rounds | No, local only |
| `load_rules.py` | Loads the default rules, by hand | No, local only |
| Nobody in this repo | `HCM-INSIGHTS.Ruleset`, used by the daily job | – |

- On a shared MDMS the learning step now stops before the paid AI call (`learn.py:214-215`). The list is made with the old rules. READ.
- The learning AI never changes the default rules. It saves ideas for them in `nba.rule_suggestion` (`learn.py:236-242`).
- The file header says the manager sees these ideas "on the dashboard" (`learn.py:3`). **No screen in this repo shows them.** The Console shows a changed value like any other, without saying that the AI changed it: its code never reads `changeNote`. The Superset copy takes only cards and answers.
- "The manager wrote it" means: the value is not the default and not the AI's last value (`learn.py:66-69`). So after a change of the default rules, older campaigns keep their own values too.
- Every record must have all 13 rules; a rule can only be switched off (`ruleset.py:107-108`).

## 5. The daily job and data loading

### 5.1 Daily job

"Older version" is the job that saved through Kafka. The present job inserts straight into Postgres.

| Finding | Severity | State now | Basis |
|---|---|---|---|
| **One broken campaign blocks all.** The engine step waits for the rule check of *every* campaign (`dags/supervisor_next_best_action_daily.py:204`) | HIGH | Still true | TESTED on older version; READ now |
| **Old data looks real.** No check that today's data arrived. A day without records gave a critical card for all 3 areas, 5 cards in total, status SUCCESS | HIGH | Still true: no such check in the job | TESTED on older version; READ now |
| **Starts too early.** The window is 120 minutes (`dags/supervisor_next_best_action_daily.py:50`), so about 16:00 for an 18:00 meeting. The log says 17:00 (`insights-engine/docs/HACKATHON_CONTEXT.md:349`, `350`, `360`) | HIGH | Still true | READ |
| **No campaign files in the repo.** Without one the job ends green and does nothing. The engine's example file also lacks the required `campaignType` (`dags/supervisor_next_best_action/campaigns.py:54-58`) | HIGH | Still true | TESTED on older version; READ now |
| **The Airflow pool `ch_analytics` is not created by any deploy file** (`dags/supervisor_next_best_action_daily.py:165`), and by default the image rebuilds its database at each start (`hcm_analytics_deploy/start.sh:3`). As far as we know, Airflow does not run a task whose pool is missing | HIGH | Still true. New: a Postgres database for Airflow can be set, and then a pool made by hand stays | READ; not tested |
| **First list of the day wins.** A partial list also counts as saved, so there is no later run with fuller data (`dags/supervisor_next_best_action/nba_reads.py:18-21`). It also blocks manual runs (`dags/supervisor_next_best_action/campaigns.py:64-66`) | MEDIUM | Still true | READ |
| **A missed day resets "days in a row"**: the job looks only at the day before (`dags/supervisor_next_best_action/nba_reads.py:23-28`) | MEDIUM | Still true here; fixed only in the other engine | READ |
| **Wrong ClickHouse database in the example settings**: `default` (`dags/supervisor_next_best_action/.env.example:10`), but the pipeline writes to `analytics` unless told otherwise (`dags/hcm_analytics/pg_to_bronze.py:73`) | MEDIUM | Still true. Both are settings now | READ |
| **CI gaps.** The insights-engine and Superset tests run in no workflow | MEDIUM | Still true | READ |

Trial fix for the first row, on the older version: grouping the two steps per campaign let the healthy campaign finish. `run_summary` then crashed, so it needs a change too. TESTED.

10 of 12 rules ran in our test on the older version. R02 and R07 are blocked because the microplan data is missing; the log still says so (line 377).

### 5.2 Data loading (`dags/hcm_analytics/pg_to_bronze.py`)

Since the first version only the database name and the connection became settings. The tests below were not repeated.

| # | Finding | Severity | Where | Basis |
|---|---|---|---|---|
| 1 | A first load that stops half way is not completed later. Only "pages" loads are redone | HIGH | `:454-456` | TESTED with a fake client |
| 2 | The next step's window is marked done *before* that step starts. If it fails, the window is not repeated | HIGH | `:660-667`, `:690-694` | Mark TESTED, rest READ |
| 3 | No link to the daily job. Some tables may be older than others when the rules run | HIGH | `:680-695` | READ |
| 4 | A corrected visit counts twice: a refusal stays after a later vaccination. Deleted visits can still count | MEDIUM | cleaning code, not in this repo | TESTED on an older copy |
| 5 | Rows saved in HCM more than 30 minutes late can be missed | MEDIUM | `:214`, `:458-464` | Condition TESTED |
| 6 | A half-made database counts as complete | MEDIUM | `:383-386` | TESTED |
| 7 | An empty ClickHouse reloads activity only from 22 December, unless the setting is changed | MEDIUM | `:77` | READ |
| 8 | Area levels are emptied and then refilled; a reader can see none in between | LOW | `:608` | READ |

### 5.3 Other findings

| Finding | Severity | Where | Basis |
|---|---|---|---|
| `autofill.py` stops when MDMS is shared: the refused write is not caught | MEDIUM | `mdms.py:44-45`, `autofill.py:69` | TESTED NOW |
| A campaign without its own rules gets no list and no log row | MEDIUM | `run.py:116` | TESTED |
| The app service shows the newest saved day, also when today failed | MEDIUM | `app_api.py:147` | TESTED |
| One failed day stops the rest of a date range | LOW | `run.py:120-129` | TESTED |
| Superset counts records synced early the *next* day as "before 17:00" | MEDIUM | `azt_supervisor_eod/sql/su_azt_team_day.sql:47` | TESTED |

## 6. Comparison with the architecture diagram

Diagram: `claude/architecture-component.puml`.

| In the diagram | In the code |
|---|---|
| Default rules → Console → campaign rules | ✅ Same |
| Field workers → sync → Postgres → ClickHouse | ✅ Same |
| Rules and feedback → AI | ✅ Same, in the recommendation engine |
| AI updates the campaign rules | 🟡 Local MDMS only |
| AI suggests default rules on the last day | 🟡 On every learning run, and nobody sees them |
| ClickHouse → Superset | 🟡 Works. The cards are copied from Postgres; the rest has its own fixed rules |
| Airflow starts at 5:30 PM | ❌ About 16:00 in code; 17:00 in the decision log |
| Airflow → query generator → AI | ❌ The scheduled job has no AI |
| Campaign rules → query generator | ❌ The generator uses the other ruleset; the recommendation engine has fixed SQL files |
| Postgres → app through Kafka | ❌ A web service exists; the app is not connected |
| App feedback → Postgres | ❌ Not connected |
| "AI Layer" with importance, size, persistence, guardrails | ❌ These are formulas and code checks, not AI |

Missing from the diagram: MDMS, `autofill.py`, the choice between actions, the app service, and the second engine.

## 7. The AI layer

### 7.1 Is it useful, per person?

| Person | Verdict (OPINION) |
|---|---|
| Facility supervisor | **Useful.** It joins facts into one plan and names teams and places. But the app data leaves out the summary and the reason |
| Field teams | **Useful.** Tasks are clear, and a team now appears by its login name or a short code |
| Campaign manager | **Weakest.** The AI may change their rules, and nothing tells them. Their own values are now safe |

### 7.2 What already works well

- Rules find and rank the problems. The AI cannot hide or re-rank a *rule* card.
- The list is there before the AI starts. If an answer is refused or missing, the standard action stays (`ai.py:168`).
- The AI never sees worker ids. Phone numbers, links, mail addresses and login names are removed from supervisors' texts.
- Place codes and team labels that are not in the facts are refused, also in lists such as "Teams B and Z".

### 7.3 What the checks can and cannot do

| Statement | What is true |
|---|---|
| "Code checks every number, place and team" | It checks that a number, code or label *appears* in the fact sheet, and in common sentence forms that a number belongs to that team. Most number words, and place names in words, are not checked |
| "Medical advice is always refused" | Only known patterns, now in both the daily answer and rule changes (`wording.py:13-21`). "Paracetamol" is refused, "azithromycin again" is not |
| "The manager sees the rule changes" | No screen marks them |

### 7.4 Findings: the daily prompt (`ai.py`, version `action-v8`)

| # | Finding | Severity | Where | Basis |
|---|---|---|---|---|
| 1 | **Untrue text can still pass.** Of the 28 bad texts, 10 are refused and 18 pass; the 2 bad suggestions pass too. Still passing: "170 children refused the medicine" (170 were expected), "Send twelve teams", "Team C did little today", invented people and places, internal field names, other languages, "Stop all visits tomorrow", and "Team D also goes to …" as a second place | HIGH | `ai.py:79-109`, `wording.py` | TESTED NOW |
| 2 | **The free team is never named in a live run.** Today's run always counts as incomplete, and then the free team is left out. The prompt now tells the AI to leave the choice to the meeting | HIGH | `run.py:35-36`, `evaluate.py:141` | TESTED NOW |
| 3 | **Feedback uses place names, the facts use codes.** The AI cannot link them | HIGH | `feedback.py:65` | TESTED NOW |
| 4 | "Prefer the supervisor's suggestion" clashes with "take no numbers from it". "Start at 06:30" is refused | MEDIUM | `ai.py:36`, `39`, `43` | TESTED NOW |
| 5 | Good text is refused: "Send 2 teams", "before 09:00", "30 minutes". **New:** "Team B has reached 205 of about 210 children in its community", where 205 is the community's own number | MEDIUM | `ai.py:97-106`, `wording.py:46-62` | TESTED NOW |
| 6 | Short place codes such as "community 0005" stay as raw labels | MEDIUM | `ai.py:95`, `171` | TESTED NOW |
| 7 | App data has no summary, no AI reason and no standard action | MEDIUM | `brief.py:45-51` | TESTED NOW |
| 8 | An AI suggestion marked "high" is listed above medium rule cards. Its area is not checked when written in words | MEDIUM | `ai.py:19`, `179` | TESTED NOW |
| 9 | Fields such as `rank`, `days_left` and `plan_percent` are not explained | LOW | `ai.py:21-53` | READ |

### 7.5 Findings: the learning prompt (`learn.py`, version `learn-v5`)

| # | Finding | Severity | Where | Basis |
|---|---|---|---|---|
| 1 | **Changes go live without the manager.** Conflicts with the 22 December decision | HIGH | `learn.py:225-234` | READ |
| 2 | **Form and known patterns are checked, not meaning.** "No action is needed, the lists are correct.", "false" entries and "paracetamol" are now refused. Still accepted: "Do not go back to {places}", a threat with the police, "azithromycin again", an invented person, other languages | HIGH | `learn.py:103-127` | TESTED NOW |
| 3 | "One step higher" cannot be followed: outcomes of plain accepts are not sent. So severity mostly goes down | MEDIUM | `learn.py:32`, `94-99` | READ now |
| 4 | "Several facilities" cannot be checked per action. Extra suggestions by one supervisor count as answers | MEDIUM | `learn.py:90-97` | TESTED NOW |
| 5 | A value may still be changed and changed back once; the third change is refused. The AI does not see earlier changes | LOW | `learn.py:108-110`, `160-163` | TESTED NOW |
| 6 | A lower severity can also change which action is chosen. Low cards get no AI text | MEDIUM | `evaluate.py:254`, `ai.py:12` | TESTED NOW |
| 7 | Little chance to learn: if 1 in 10 facilities gets a card, 5 answers need about 50 facilities, and a campaign may last 4 days. Answers to AI texts no longer count, so the more cards the AI words, the fewer answers there are | MEDIUM | `learn.py:20`, `191-194` | OPINION |
| 8 | Four reasons have no instruction: wrong time, already done, duplicate, other. "Many" is not defined | LOW | `learn.py:28-33` | READ |
| 9 | Some good changes are refused, for example a new time or the word "dose" | LOW | `learn.py:121-124` | TESTED NOW |
| 10 | The AI's explanation (`why`) is only cleaned of private data, not checked | LOW | `learn.py:143`, `151` | TESTED NOW |

Good: limits, on/off and "critical" stay with people. The manager's own values stay, and `REPEAT_DELIVERIES` never becomes less important. Severity moves one step, and at most one step from the default. It learns once a day. If a manager saves at the same moment, the AI's change stops.

### 7.6 Findings: the call and its connections

| # | Finding | Severity | Where | Basis |
|---|---|---|---|---|
| 1 | A repeat run whose facts changed first puts the rule's text back, until the AI answers again. Without calls left, the AI text is gone. Cards that were answered keep their text | MEDIUM | `run.py:69-75`, `store.py:88-91` | TESTED on older version; READ now |
| 2 | In a repeat run on the same day, a rejected AI suggestion with other words is a new card and is asked again | MEDIUM | `store.py:29` | TESTED on older version; READ now |
| 3 | Missing AI texts are written only in `nba.run`. No screen shows that | LOW | `run.py:77`, `store.py:103-105` | READ |
| 4 | The answer format has no field descriptions and accepts any rule or field name. Code refuses wrong ones afterwards | LOW | `ai.py:17-20`, `learn.py:24` | READ |
| 5 | A backup model that is not in the price list gets the price of the model that was asked | LOW | `ai.py:127` | TESTED NOW |
| 6 | The AI package has a minimum version, not a fixed one | LOW | `recommendation-engine/requirements.txt` | READ |

Tested now with a pretend AI: without a key, the first two calls give "no answer" and the rest are not asked; a cut-off answer is asked again in the next run; a lower suggestion limit causes a new call. The saving in Postgres around it was only read.
