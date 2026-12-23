# SUBMISSION

## Team
- Team name: The Daily Dozen
- Team id (from organisers): to be added
- Use case: 6
- Members (GitHub handle):
  - bhaswatmandal-egov
  - JatinS-eGov
  - mayankv-egov
  - pranavrutagi-egov
  - salaudeenn-egov
- Contact for the bot (GitHub handle): bhaswatmandal-egov

## Problem
Every evening at about 18:00, a health facility supervisor meets the vaccination teams and decides what each team does tomorrow. The dashboard shows numbers, but the supervisor must turn them into actions by hand. Nothing is stored, so nobody can see what was advised, what was decided, or whether the same problem came back. The limits are fixed inside the dashboard code.

## Users
- **Health facility supervisor** (main user): uses an Android phone in the evening meeting. The page is part of the HCM field app and needs a connection to load the list.
- **Campaign manager**: uses the HCM Console on a computer. Sets the rules of a campaign and looks at all facilities in Superset.

## Approach
1. **Rules in HCM master data (MDMS).** Each campaign type (AZT, SMC, bed nets, polio) has a default list of 13 rules. A new campaign gets its own copy, and the campaign manager can switch rules on and off, and change severities, limits and actions in the Console.
2. **Daily run before the meeting.** An Airflow job starts it. The queries read the campaign data in ClickHouse.
3. **Next best action.** For each problem the engine finds the likely cause, sets the severity and chooses the plan with the best score. Every row has the evidence and the limit of its rule.
4. **AI with checks.** AI can improve the action text. Code checks every number, place and team in the answer. If a check fails, the text of the rule stays. The AI gets no names, logins or GPS points.
5. **One store.** The list, the answers and the run log are saved only in our Postgres tables. Superset and the app service read the same rows.
6. **Learning.** The supervisor accepts, rejects with a reason, or suggests an own action. Rejected plans get a penalty and lose their place. After enough answers the AI may change the severity or action of a rule in that campaign, but never a limit.

Read more: `recommendation-engine/README.md`, `health-campaign-services/insights-engine/README.md`, `health-campaign-services/utilities/superset-dashboards/azt_supervisor_eod/README.md`.

### What is ready, and where to check
| Deliverable | State on 23 December | Where to check |
|---|---|---|
| 1. Scheduled daily run | Partly. The scheduled job runs our query engine and saves its list in the tables that the app and Superset read. The penalty and the AI are not part of the scheduled run yet | `health-campaign-services/utilities/airflow-dags/dags/supervisor_next_best_action_daily.py` |
| 2. Stored list, no duplicates after a second run | Works, in Postgres | `recommendation-engine/engine/postgres_tables.sql`, `tests/test_flow.py` |
| 3. Records counted where they happened | Partly. Built with GPS points, tested on made-up area outlines | `health-campaign-services/insights-engine/metrics/placed_records.sql` |
| 4. Versioned rules | Works. Each row has the version of its rule, and each run keeps the rules it used | `recommendation-engine/engine/ruleset.py`, `nba.run` |
| 5. A rule for each severity | Works: critical, high, medium and low | `recommendation-engine/mdms/rules/` |
| 6. Superset view | Partly. The view `nba.action_list` is ready; the dashboard still uses its own queries | `recommendation-engine/engine/postgres_tables.sql` |
| 7. Repeated problems | Works: new, repeated, solved, and days in a row | `recommendation-engine/tests/test_action_list.py` |
| 8. Readiness log | Works: start, finish and error of each run | `nba.run` |
| 9. Reusable | Works for four campaign types. Another type needs a rule record, no code | `recommendation-engine/README.md` |

## How to run
The commands need only Python 3.12. `pgserver` is a Postgres that comes with pip, used here so that no database has to be prepared. The service starts with empty tables. The tests run the whole flow on made-up data: rules, list, answers, penalty and the next day.

```run
setup: pip install -r recommendation-engine/requirements.txt pgserver
start: cd recommendation-engine && NBA_PG=$(python -c "import pgserver; print(pgserver.get_server('/tmp/nba-pg', cleanup_mode=None).get_uri())") NBA_LOCAL=1 HCM_TENANT_ID=kb NBA_HOST=0.0.0.0 NBA_PORT=5000 python -m engine.app_api
port: 5000
test: cd recommendation-engine && NBA_PG=$(python -c "import pgserver; print(pgserver.get_server('/tmp/nba-pg-test', cleanup_mode=None).get_uri())") python -m pytest -q tests
```

`NBA_LOCAL=1` switches the HCM login check off. It is only for a local test with no real data.

See how a rule becomes a query, without a database: `cd health-campaign-services/insights-engine && pip install -r requirements.txt && python -m engine sql R03 --date 2026-12-22`

## HCM parts used
- [x] Sandbox DB schemas/tables: ClickHouse copies of project, task, beneficiary, household member, stock, stock count and boundary names. Read only.
- [x] HCM APIs (endpoints): user login check, project and project staff search (which facilities a supervisor may see).
- [x] Boundaries / MDMS: MDMS v2 search, create and update for the rule records `HCM.NBA_RULES`.
- [x] HCM app (tenant kb) screens or flows: a rules page in the Console's campaign setup, and an insights page in the field app.

## Primary user journey
- Persona: health facility supervisor with an Android phone, before the 18:00 meeting
- Goal: know the most important problems of the facility and decide what each team does tomorrow
- Start URL: the insights page is inside the Android field app, so it has no web address
- Test login: none for the check below
- Steps:
  1. Open the insights page in the field app. The problems are sorted by severity.
  2. Open the first card. It shows the place, the evidence, the limit, the action, and for how many days the problem is there.
  3. Accept the action, or reject it with a reason.
  4. Write an own suggestion if another action is better.
  5. The next evening, see which problems are new, repeated or solved.

**State today:** the page works with sample data and is not connected to the service yet. The steps from the list to the answers and the next day are covered by `recommendation-engine/tests/test_flow.py`.

The block below is only a check that our service starts and offers the three calls of the app. It is not the supervisor's journey.

```journey
start_url: http://localhost:5000/health
steps:
  - say: The service is up and its tables are made
    goto: /health
    expect_text: UP
  - say: The app can ask for the list
    goto: /openapi.json
    expect_text: /insights/v1/_search
  - say: The app can save an answer
    goto: /openapi.json
    expect_text: /insights/v1/decision/_create
```

## Deployed URL (optional)
The app service: https://nbaapp-dailydozen.hack.digit.org

It is an API for the field app and has no home page, so the address alone answers `404 Not Found`. To check it:

| Address | What it shows |
|---|---|
| https://nbaapp-dailydozen.hack.digit.org/health | `{"status":"UP"}`: the service and its database work |
| https://nbaapp-dailydozen.hack.digit.org/docs | The three calls of the app, with their fields |

The three calls are `POST` and need the login token of a health facility supervisor. Without a valid login they answer 401, and for a facility of someone else 403.

It has lists for two past days each of an AZT and an MR-DN campaign, made from the sandbox data without AI.

## Demo video and deck
- Demo video (3-5 min, link): not ready yet
- Slide deck (link, and/or a PDF/PPTX in `submission/`): not ready yet

## Assumptions & gaps
- **The parts are built but not fully joined.** The scheduled job, the dashboard and the app page must still be connected to the recommendation engine and its tables.
- The sample data of the app page is made up.
- Most limits of AZT, SMC and bed nets come from past campaigns. There is no past polio campaign in the data, so polio takes the AZT limits. Campaign experts must still approve all limits.
- Two rules of the starting set, planned zones and planned blocks without visits, need microplan data that we do not have.
- Counting by GPS needs the real outlines of the areas.
- At 18:00 many records are still on the phones. The engine then judges coverage up to yesterday and first names the teams that must sync.
- We do not measure yet on how many days the list was ready before the meeting. The run log has the times for it.
- The AI step runs only when it is switched on and a key is set. Without it, the list uses the action texts of the rules.

## Roadmap
None of this is built yet. First we finish the gaps above.
1. **Was yesterday's action done?** The next evening starts with the open actions: done, partly or not done. Today we only know that the supervisor agreed.
2. **Preview of a rule change.** The campaign manager sees which facilities a new limit would list on past days, before saving it.
3. **District view.** A Superset list of the facilities that need help most, for the person who can move a team.
4. **Alarm for a late list.** A named person gets a message when there is still no complete list after the last run of the evening, before the meeting starts.
5. **More channels.** A second channel, such as mail or SMS, through HCM's existing notification service, with counts only and no names or places.

## What changed since last feedback
- First version of this file.
