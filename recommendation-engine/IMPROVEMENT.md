# Improvements that fit the present architecture

Checked on 23 December 2026 at commit `062bcf6e` of the team branch; line numbers belong to that commit. M1, S5 and D2 were updated on 24 December for `eb578d21`, which connects the app page. Source: an internal review note, checked claim by claim against the code.
The diagrams meant here are `claude/architecture-component.puml` and `claude/architecture-sequence.puml`.

## 1. Summary

**Do these three now:**
1. Build the app with the service address and try it on a phone with a supervisor login (M1). The page is connected in code since pull request #313; nobody has recorded a check with a real list.
2. Check that the daily service runs on the server (M2). It is built and tested, but nobody has confirmed that it runs there.
3. Correct `SUBMISSION.md` (M3). Several of its statements no longer match the code; section 5 has new wording.

**The architecture stays the same.** One item (connecting the app page) completed a link that the diagram already shows. One item (SMC places) adds one query inside an existing link. All others stay inside an existing box.

**Where to start:** the checks of M1 and M2. Both are short, need no code, and M3, S4, S7 and M6 wait for them. **No item has an owner yet.**

**Does the "must do" group fit before the deadline?** The code left in it is small, about 70 lines. The risk is in the checks: an app build, a phone, a supervisor login and the server.

**Three places where the code differs from the diagram.** Only the labels need a change:

- The box "Airflow DAG" is now the engine's own service, `engine/daily.py`. It starts at 17:30 and 17:50.
- Importance, size and persistence are plain calculations (`engine/score.py`), not AI. The AI only writes texts.
- The app's answers go through a small app service (`engine/app_api.py`) to Postgres, not through Kafka.

## 2. The list, in order

Lines are estimates and include tests. "Before" and "after" mean the submission deadline, 24 December 2026, 18:00, as given to us; confirm it with the organisers. M = must do, S = should do, T = if time is left, D = needs a team decision. SMC (code `MR-DN`) is the malaria medicine campaign, AZT the azithromycin campaign.

| #  | Improvement                                         | Why                                                                 | Effect on the diagram                           | Files                                                                                                                                                                    | Lines                                    | Risk                                      | Depends on                    | When                                 |
| -- | --------------------------------------------------- | ------------------------------------------------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------- | ----------------------------------------- | ----------------------------- | ------------------------------------ |
| M1 | Try the connected app page on a phone | Connected in code (#313), not yet confirmed with a real list | COMPLETES: PostgreSQL -> APK, APK -> PostgreSQL | app settings; `home.dart` for the role | 0 to 10 | High: needs a build and a phone | App build, a supervisor login | Before |
| M2 | Run the daily service on the server                 | A scheduled run is part of the brief                                | NONE: box "Airflow DAG"                         | none; settings only                                                                                                                                                      | 0                                        | Medium: two engines must not run together | Access to the server          | Before                               |
| M3 | Correct `SUBMISSION.md`                           | Some statements do not match the code                               | NONE                                            | `SUBMISSION.md`                                                                                                                                                        | about 30                                 | None                                      | -                             | Before                               |
| M4 | Test: a rejected plan gives another action          | No test covers the whole way                                        | NONE: AI Layer                                  | new test in `recommendation-engine/tests`                                                                                                                              | about 20                                 | None                                      | -                             | Before                               |
| M5 | Add an open licence                                 | The brief asks for one                                              | NONE                                            | `recommendation-engine/LICENSE`                                                                                                                                        | 21                                       | None                                      | A short yes from the team     | Before                               |
| M6 | Record the video and make the slides | Both are required; `SUBMISSION.md` says "not ready yet" | NONE | none | 0 | Medium: needs a working flow to show | M1, M2 | Before |
| S1 | Remove more private details before the AI           | Typed team codes and positions get through                          | NONE: PostgreSQL -> AI Layer                    | `engine/feedback.py`, `engine/evaluate.py`, `README.md`, tests                                                                                                     | 10-15                                    | Low                                       | -                             | Before                               |
| S2 | Copy fewer columns to ClickHouse                    | Supervisor ids and typed reasons are copied, and nothing reads them | NONE: PostgreSQL -> ClickHouse                  | `nba_to_bronze.py`, its test                                                                                                                                           | 15-20                                    | Low                                       | -                             | Before                               |
| S3 | Show limit, rule version and "solved" in Superset   | The brief asks for them in the view                                 | NONE: ClickHouse -> Superset                    | `nba_sql/nba_actions.sql`, setting `NBA_TABLES`, test                                                                                                                | about 25                                 | Medium: live dashboard, changed by hand   | S2 (same file)                | Before, if there is time to check it |
| S4 | Share of days on which the list was ready           | The brief closes on this number                                     | NONE: PostgreSQL                                | `engine/postgres_tables.sql`, test                                                                                                                                     | about 25                                 | Low                                       | M2                            | Before                               |
| S5 | A "sync first" note in the app | The card about unsynced teams can stand low in the list | NONE: APK | app page | about 15 | Low | M1 | After M1 |
| S6 | Wider checks in CI                                  | Several of our folders are not scanned or tested                    | NONE                                            | `.github/workflows/recommendation-engine.yml`                                                                                                                          | 10-15                                    | Low                                       | -                             | Before                               |
| S7 | Write down one real run time                        | We state no measured number                                         | NONE                                            | `SUBMISSION.md`                                                                                                                                                        | 3                                        | None                                      | M2                            | Before                               |
| T1 | Find the facility of an SMC place without its code  | A critical rule cannot fire for SMC                                 | SMALL: ClickHouse -> AI Layer, one more query   | `engine/sql/`, `evaluate.py`, `app_api.py`, `store.py`, `feedback.py`, tests                                                                                   | 25-40 for the rules, more for all places | Medium: other cards appear                | Check on real data            | After, or before any SMC use         |
| T2 | Show the action before and after the AI             | Both texts are saved, only one is shown                             | NONE: PostgreSQL                                | `engine/postgres_tables.sql`, test                                                                                                                                     | about 6                                  | Low                                       | S3 for Superset               | If time is left                      |
| T3 | Stronger checks of AI texts                         | Some wrong sentences can pass                                       | NONE: Guardrails                                | `engine/wording.py`, tests                                                                                                                                             | about 25                                 | Medium: good texts may be refused         | -                             | After                                |
| T4 | Expect children also in places missed once before   | Places left out in one earlier round get no card                    | NONE: AI Layer                                  | `engine/evaluate.py`, tests                                                                                                                                            | about 10                                 | Medium: more cards                        | Check on real data            | After                                |
| T5 | Put the card tables in the dashboard script         | A new run of the script resets their row rule                       | NONE: Superset                                  | `build_dashboard.py`, tests                                                                                                                                            | 60-100                                   | Medium: live dashboard                    | S3                            | After                                |

Section 4 has one more small change that waits for a team decision: D1.

## 3. The items

Short names: `RE` = `recommendation-engine`, `APP` = `health-campaign-field-worker-app/apps/health_campaign_field_worker_app/lib`, `SUP` = `health-campaign-services/utilities/superset-dashboards/azt_supervisor_eod`, `DAGS` = `health-campaign-services/utilities/airflow-dags/dags`.

### Must do

**M1. Try the connected app page on a phone**

- Today: the page reads the list and sends answers and suggestions through the app service (`APP/data/insights/api_insights_repository.dart`). It asks for a reason code with each reject and has no Undo. Without the setting `INSIGHTS_API_URL` it shows sample data, marked as such.
- Check first: the app builds. Our CI does not build it. The project's `referenceID` must be the campaign number of the list, because the page sends it as the campaign.
- Then: set `INSIGHTS_API_URL` in the app's local `.env`, never in the repo.
- Still open: any role with "SUPERVISOR" in its name sees the tile (`APP/pages/home.dart:2233`), but the service accepts only `HEALTH_FACILITY_SUPERVISOR`. Others get an error.
- Diagram: completes both arrows between PostgreSQL and the APK.
- Done when: a supervisor login on a phone loads a real list, one accept and one reject are in `nba.decision`, and both still show after the page is opened again.
- If skipped: we may only say "connected in code", not "works for supervisors".

**M2. Run the daily service on the server**

- Today: `RE/engine/daily.py` starts the lists of all campaigns that run on that day (log lines 444 to 446, USER). We found no deployment file for it in the repo, and we do not know if it runs.
- Change: start it beside the app service with the same settings and `NBA_TIMEZONE`. Before that, check if the Airflow job `supervisor_next_best_action_daily` is on for the same campaigns, and switch it off if it is (nobody has checked): `engine.run` replaces the rows of the day (`RE/engine/store.py:74-84`).
- Limit: it lists only campaigns that run today and have delivery records today. For past days, use `python -m engine.run`.
- Diagram: takes the place of the box "Airflow DAG". `nba_to_bronze` stays in Airflow.
- Done when: `nba.run` has a row with status `success` that nobody started by hand, finished before 18:00.
- If skipped: we may only say "built and tested", not "runs every evening".

**M3. Correct `SUBMISSION.md`**

- Today: several statements are older than the code. Section 5 has them with new wording.
- Diagram: untouched. Done when: each sentence of section 5 is replaced or no longer needed.
- If skipped: readers find statements that the code does not support.

**M4. Test: a rejected plan gives another action**

- Today: `RE/tests/test_score.py:63` tests the change inside the engine. `RE/tests/test_flow.py:152` goes through the app service, but its problem has only one plan.
- Change: one test with two cases. List, reject with `UNSUITABLE_ACTION`, next list has another action; and without an answer the action stays. We tried this test and it passes.
- Note: the problem must be critical. For a less severe one, showing the same plan again costs points, so the action can change without any answer.
- Diagram: untouched. Done when: the test is in CI.
- If skipped: our main learning claim has no test of its own.

**M5. Add an open licence**

- Today: `health-campaign-services/LICENSE` is MIT and covers `insights-engine`. `recommendation-engine` has none.
- Change: the same MIT text in `RE/LICENSE`, after a yes from the team.
- Diagram: untouched. Done when: the file is in the team branch. If skipped: one part of deliverable 10 stays open.

**M6. Record the video and make the slides**
- Change: a video of 3 to 5 minutes and a slide deck, both linked in `SUBMISSION.md`. Show totals only, no worker codes.
- Done when: both links open without a login.

### Should do

**S1. Remove more private details before the AI**

- Today: names, logins and GPS points of the campaign data are not sent. The words that supervisors type are sent. `RE/engine/feedback.py:10-19` removes phone numbers, mail addresses, links and known logins, but not every team code and not positions.
- Change: also remove team codes and coordinates. Correct the sentence "No names, logins or GPS points" in `RE/engine/evaluate.py:285` and `RE/README.md:54`. A typed name of a person cannot be found reliably, so the text must say so.
- Diagram: same arrow, less data. Done when: a test with a code and a position shows neither in the AI's input.
- If skipped: only the corrected sentence protects us from a wrong claim.

**S2. Copy fewer columns to ClickHouse**

- Today: `DAGS/hcm_analytics/nba_to_bronze.py:41` copies the tables `recommendation` and `decision` with every column (`:131`). This includes who answered and the typed reason. No dashboard query in the repo reads them.
- Change: leave out `decided_by`, `decided_by_role` and `reason`. Ask the owner of the dashboard first if a chart outside the repo uses them.
- Diagram: same arrow, fewer columns. Done when: the test shows that the copy has no such column and the rule feedback chart still works.
- If skipped: everybody who can read that database can read them.

**S3. Show limit, rule version and "solved" in Superset**

- Today: `SUP/nba_sql/nba_actions.sql:5-16` shows severity, issue, detail, action and new or repeated. The view `nba.action_list` already has the limit, the rule version and "solved" (`RE/engine/postgres_tables.sql:102-110`).
- Change: add `action_list` to `NBA_TABLES` and read it in `nba_actions.sql`. Keep the facility column `hf_code`, because the row rule for supervisors uses it. The table in Superset was added by hand, so it must also be changed by hand.
- Diagram: same path, Postgres to ClickHouse to Superset. Done when: a supervisor login sees only the own facility, and one solved problem is shown as solved.
- If skipped: the dashboard does not show the limit or which problems are gone.

**S4. Share of days on which the list was ready**

- Today: `nba.run` has start and finish. The column for the meeting time (`RE/engine/postgres_tables.sql:7`) stays empty for runs of this engine.
- Change: one view that says for each campaign day if a successful run finished before 18:00 local time. Days without any run count as not ready. We tried such a view on made-up runs and it works. Reader: the campaign manager in Superset.
- Diagram: inside PostgreSQL. Done when: a test has one day in time, one late and one missing.
- If skipped: we cannot show this number. Do not state a share before there are real evenings.

**S5. A "sync first" note in the app**

- Today: the page now shows when the list was made, with the date. The engine puts the card about unsynced teams first (`RE/engine/evaluate.py:272`), but the app list is sorted by severity (`RE/engine/brief.py:44`), so the card can stand lower.
- Change: a short note on top when a rule is `TEAMS_NOT_SYNCED`. Keep the order by severity, because the app contract asks for it.
- Diagram: inside the APK box. If skipped: supervisors may act on a list that misses many of today's records.

**S6. Wider checks in CI**

- Today: the workflow starts for two folders (`.github/workflows/recommendation-engine.yml:5`) and scans four for secrets (`:66`).
- Change: add `insights-engine` and the Superset folder to both, and run the 32 Superset tests, which pass today.
- Diagram: untouched. If skipped: a mistake there is found only by hand.

**S7. Write down one real run time**

- Change: take `finished_at - started_at` from `nba.run` of one real run, and the number of visits of that campaign day. Write both in `SUBMISSION.md`.
- If skipped: say that we have no measured time on campaign data.

### Only if time is left

**T1. SMC places without their code.** The engine cuts a place code at "_" to find its facility (`RE/engine/evaluate.py:133`; also `app_api.py:145`, `store.py:35`, `feedback.py:27`). SMC codes in our data have no "_". So the critical rule "no deliveries" cannot fire, and the plan "communities not reached" cannot appear. Tested on made-up codes: with "_" the rule finds the place, without it finds nothing. Change: read the parent from the place records and keep the cut as a fallback. Compare both ways on AZT first. If skipped: say the limit openly and use AZT.

**T2. Action before and after the AI.** Both are saved as `standard_action` and `action`. Add the first one as the last column of `nba.action_list`. The app contract stays as it is.

**T3. Stronger checks of AI texts.** The checks look for known patterns, mostly in English, and cannot prove that a sentence is true. Add numbers written as words and the campaign's other languages. If a text is refused, the rule's text stays, so the list is never empty.

**T4. Places missed once before.** Expected children are worked out only for places seen in every earlier round (`RE/engine/evaluate.py:128`). Use places seen in any earlier round. This makes more cards, so check it on past days first.

**T5. Card tables in the dashboard script.** `SUP/build_dashboard.py:768` writes the row rule with only its own tables. The card tables were added by hand, so do not run the script again until they are part of it.

## 4. Items that need a team decision first

Log lines are those of `health-campaign-services/insights-engine/docs/HACKATHON_CONTEXT.md`. We decide nothing here.

| #  | Question                                                                                                                                                                                           | Log                                                                                                                          | Options                                                                                                        | Recommendation                                                                                                                                                                                |
| -- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1 | Is a supervisor asked again when the rule shows a **new action**? Today the new action is already marked "rejected" the next day, and accepting it is refused (tested)                       | 363, USER: once per supervisor, rule and version. 426, USER: AI texts are asked on every card                                | (a) keep; (b) ask again when the plan is a new one                                                             | (b). It needs one line in `RE/engine/app_api.py:53`, a test and a line in the app contract, about 25 lines in all. No new box or arrow. Answers saved before the change are asked again     |
| D2 | Where is the **one team name** still missing? Decided on 24 December: `TM-...`. Cards and the Airflow job use it; the dashboard script in the repo still says `Team ...` (`SUP/sql/su_azt_task.sql:8`), so its Team filter finds no such card | 24 December, USER: "the same `TM-` code as in Superset" | Change the script, or confirm that the live dashboard already differs from it | Check the live dashboard first, then bring the script in line |
| D3 | Are 17:30 and 17:50, and unsaved copies of the default rules, right?                                                                                                                               | 447, CLAUDE. Lines 444 to 446 (USER) settle that this engine makes the lists by itself every evening                         | (a) confirm; (b) other times                                                                                   | (a)                                                                                                                                                                                           |
| D4 | Does "insert only" still hold? This engine updates and deletes rows of the same day when it runs again                                                                                             | 388, USER; newer: 444, USER                                                                                                  | (a) limit the rule to answers and suggestions, which the database already protects; (b) keep it for all tables | (a). Old cards stay stored and are marked as not current (tested)                                                                                                                             |
| D5 | Is the ClickHouse copy of our results wanted?                                                                                                                                                      | 342, USER: stored in Postgres. No line about the copy. Line 453: the brief asks for a table in the store that Superset reads | (a) confirm: Postgres is the master, ClickHouse has a copy; (b) let Superset read Postgres                     | (a). It meets the brief, and the diagram already shows it. Do S2 with it                                                                                                                      |
| D6 | May the learning step change rules without approval?                                                                                                                                               | 429, CLAUDE: still open                                                                                                      | For the team. We propose no design                                                                             | Until then, say that it is not active on a shared server                                                                                                                                      |

## 5. Statements in `SUBMISSION.md` that no longer match the code

Ready to paste. The words describe the code. Before pasting, confirm on the server that the daily service runs (Approach 2, deliverable 1), that the copy job runs (Approach 5) and that the dashboard has the card tables (deliverable 6). If not, write "built, not running yet".

**Team block**

> - Team id (from organisers): the-daily-dozen
> - Use case: 03, Supervisor Next Best Action

Add to the members: `sruthi-egov`. (Source: `hackathon/usecases.yml` and `hackathon/teams.yml` on `main`. The organisers' files have no other team id than this short name.)

**Approach 1, rules**

> Each campaign type (AZT, SMC, bed nets, polio) has a default list of 13 rules. A campaign uses the default rules of its type until the campaign manager saves its own rules in the Console. There the manager can switch rules on and off, and change severities, limits and actions.

**Approach 2, daily run**

> A service of our engine starts at 17:30 and 17:50 and makes the list of every campaign that runs that day. The queries read the campaign data in ClickHouse.

**Approach 4, AI input and checks**

> AI can improve the action text. Code checks the figures, place codes and team labels in the answer, and looks for unsafe wording. If a check fails, the text of the rule stays. The checks cannot prove that a sentence is true. From the campaign data, the AI gets no names, logins or GPS points. It also gets what supervisors typed. We remove phone numbers, mail addresses, links and known team logins from that text, but a name typed by hand can remain.

**Approach 5, the store**

> Postgres is the master for the list, the answers and the run log. The app service reads it directly. A copy of the list and the answers goes to ClickHouse every five minutes for Superset.

**Approach 6, learning**

> The supervisor accepts, rejects with a reason, or suggests an own action. A plan rejected as unsuitable gets a penalty and can lose its place to another plan. Three of the 13 rules have more than one plan today. A second step, where the AI changes the severity or action of a rule after enough answers, is built but not active on a shared server.

**Deliverable 1** (use the second sentence only after M2 is done)

> Built and tested. It runs on the server every evening. The penalty is part of the run; the AI is used when it is switched on. | `recommendation-engine/engine/daily.py`

**Deliverable 6**

> Partly. The dashboard shows our list, repeated problems and the supervisors' answers per rule. The limit, the rule version and solved problems are only in the view `nba.action_list` so far. | `health-campaign-services/utilities/superset-dashboards/azt_supervisor_eod/nba_sql/`

**Deliverable 9**

> Works for AZT. The rules for SMC, bed nets and polio are there. For SMC, rules that need the area above a place do not work yet. Another type needs a rule record, no code.

**HCM parts used, APIs**

> user login check, project and project staff search (which facilities a supervisor may see), campaign search (which campaigns run today), and the access lists in MDMS (which role may use our API).

**Assumptions & gaps, first point** (also replaces "State today" under the user journey)

> The app page is connected to the service in code. It has not been confirmed with a real list on a phone yet. The daily run, the app service and the dashboard tables use the same results.

**Assumptions & gaps, new point**

> SMC (`MR-DN`): place codes in this data do not show which facility a place belongs to. So the rule "no deliveries" cannot find anything there yet, and saved rows have no district. We use AZT to show the full flow.

**Assumptions & gaps, evening data**

> At 18:00 many records are still on the phones. The engine then judges coverage up to yesterday. Where fewer than 75% of the teams have synced, it does not judge coverage and tells which teams must sync.

## 6. Looked at and left out

- **Web page in place of the app page:** too large. It needs its own login and browser access, and the team chose the app page.
- **Schedule the recommendation engine:** already done, `RE/engine/daily.py`.
- **Run a saved day again with a changed limit:** already works with `engine.run`. The old rows stay stored (tested).
- **Merge the two engines:** not needed. Only this engine makes the lists (log line 444, USER).
- **Push message "the list is ready":** decided (log line 336, USER) but not small. It needs a lookup from facility to supervisor and a push path that is not in the diagram.
- **Second plans for more rules:** campaign experts must agree on the texts first.
- **Count by GPS place, and the two rules on planned zones and blocks:** the code or the rule waits for area outlines and microplan data that we do not have.
- **Offline answers in the app:** the page needs a connection for now, and `SUBMISSION.md` says so.
- **Changes to the penalty:** a team matter. Nothing is proposed.

## 7. What we know, and how

**Tested** at `062bcf6e`, with made-up data on a throwaway Postgres:

- 317 tests of the engine, 113 of the Airflow jobs and 32 of the dashboard pass.
- A rejected critical plan gives another action the next day, and the control without an answer keeps it. The new action is shown as already rejected (D1).
- A second run of a saved day with another limit keeps the old rows.
- The one-line changes of D1 and D2: 316 of 317 tests pass. The one that fails expects the old team name.
- The view of S4, the SMC limit of T1, and what S1 removes today.
- The public addresses `/health`, `/docs` and `/openapi.json` of the app service answer.

**Read in code only:** the app page, the Superset queries and script, the copy job, the Airflow job, CI.

**Opinion or estimate:** all line counts, risks and the order.

**Not checked by anybody:**

- A build of the app by us, and the page on a phone. The code of #313 was read, not run.
- A real supervisor login, a real list, and whether its project has the campaign number of the list.
- If the daily service runs on the server, if the Airflow job is off there, and if any campaign runs on these days.
- The row rule in the live Superset, the Console page with the real MDMS, and a real answer of the AI.
- 18 tests of `insights-engine` that need a ClickHouse.
- The official brief word for word: it is not in this checkout. We used the summary in `HACKATHON_GUIDELINES.md`, section 5.
