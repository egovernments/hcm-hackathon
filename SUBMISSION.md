# SUBMISSION

## Team
- Team name: The Daily Dozen
- Team id (from organisers): the-daily-dozen
- Use case: 6
- Members (GitHub handle):
  - bhaswatmandal-egov
  - JatinS-eGov
  - mayankv-egov
  - pranavrutagi-egov
  - salaudeenn-egov
  - sruthi-egov
- Contact for the bot (GitHub handle): bhaswatmandal-egov

## Problem
Every evening at about 18:00, a health facility supervisor meets the vaccination teams and decides what each team does tomorrow. The dashboard shows numbers, but the supervisor must turn them into actions by hand. Nothing is stored, so nobody can see what was advised, what was decided, or whether the same problem came back. The limits are fixed inside the dashboard code.

## Users
- **Health facility supervisor** (main user): uses an Android phone in the evening meeting. The page is part of the HCM field app and needs a connection to load the list.
- **Campaign manager**: uses the HCM Console on a computer. Sets the rules of a campaign and looks at all facilities in Superset.

## Approach
1. **Rules in HCM master data (MDMS).** Each campaign type (AZT, SMC, bed nets, polio) has a default list of 13 rules. A new campaign gets its own copy, and the campaign manager can switch rules on and off, and change severities, limits and actions in the Console.
2. **Daily run before the meeting.** It starts by itself every evening for each campaign that runs that day. The queries read the campaign data in ClickHouse.
3. **Next best action.** For each problem the engine finds the likely cause, sets the severity and chooses the plan with the best score. Every row has the evidence and the limit of its rule.
4. **AI with checks.** AI can improve the action text. Code checks every number, place and team in the answer. If a check fails, the text of the rule stays. The AI gets no names, logins or GPS points.
5. **One store.** The list, the answers and the run log are saved only in our Postgres tables. The app service reads them there. Superset reads a copy that is renewed every 5 minutes and never changes them.
6. **Learning.** The supervisor accepts, or rejects with a reason and own words. Rejected plans get a penalty and lose their place. After enough answers the AI may change the severity or action of a rule in that campaign, but never a limit.

Read more: `recommendation-engine/README.md`, `health-campaign-services/utilities/superset-dashboards/azt_supervisor_eod/README.md`.

### What is ready, and where to check
| Deliverable | State on 24 December | Where to check |
|---|---|---|
| 1. Scheduled daily run | Works on the server, set for 17:30. It includes the penalty. The AI is switched off there. The lists so far were started by hand, because they are for past days | `recommendation-engine/engine/daily.py`, `tests/test_daily.py` |
| 2. Stored list, no duplicates after a second run | Works, in Postgres | `recommendation-engine/engine/postgres_tables.sql`, `tests/test_flow.py` |
| 3. Records counted where they happened | Partly. Each record counts in the area that HCM saved with it. Records outside the team's own facility are a rule of their own. The area is not checked with GPS yet | `recommendation-engine/engine/sql/tasks.sql`, `worker_day.sql` |
| 4. Versioned rules | Works. Each row has the version of its rule, and each run keeps the rules it used | `recommendation-engine/engine/ruleset.py`, `nba.run` |
| 5. A rule for each severity | Works: critical, high, medium and low | `recommendation-engine/mdms/rules/` |
| 6. Superset view | Works for the five-day campaign below: the list by day and facility, the answers, the penalty, and the changes that the AI suggests. The numbers of the campaign itself are on the AZT dashboards | Superset, dashboard `azt-demo-campaign`; `health-campaign-services/utilities/superset-dashboards/azt_supervisor_eod/README.md` |
| 7. Repeated problems | Works: new, repeated, solved, and days in a row | `recommendation-engine/tests/test_action_list.py` |
| 8. Readiness log | Works: start, finish and error of each run | `nba.run` |
| 9. Reusable | Works for four campaign types. Another type needs a rule record, no code | `recommendation-engine/README.md` |
| 10. Page in the field app | Works: list with filters by severity, accept, reject with a reason, all answers sent with one Submit | `health-campaign-field-worker-app/apps/health_campaign_field_worker_app/lib/pages/insights/` |

### The whole flow on five days
We made a campaign in the Console, changed its rules there, and ran its five days one after the other. The results are in the Postgres of the server. The delivery data came from a past AZT campaign in the sandbox.

| Step | Result |
|---|---|
| Lists | 3,234 recommendations. Each day has 344 to 518 facilities |
| Answers | 1,638, of them 9 by a person. The others were made by a program, because we have one supervisor login |
| Penalty | The average went up from 2.0 on day 1 to 4.0 on day 5: rejected and repeated plans lose their place |
| AI | It changed rules of this campaign after each day. Example: the program was set to reject one rule often, and the AI lowered the severity of that rule from medium to low for the next day |
| Default rules | The AI only suggests changes for the next campaigns. The campaign manager decides |

This shows that the parts work together. It does not show how real supervisors will answer.

## How to run
The commands need only Python 3.12. `pgserver` is a Postgres that comes with pip, used here so that no database has to be prepared. The service starts with empty tables. The tests run the whole flow on made-up data: rules, list, answers, penalty and the next day.

```run
setup: pip install -r recommendation-engine/requirements.txt pgserver
start: cd recommendation-engine && NBA_PG=$(python -c "import pgserver; print(pgserver.get_server('/tmp/nba-pg', cleanup_mode=None).get_uri())") NBA_LOCAL=1 HCM_TENANT_ID=kb NBA_HOST=0.0.0.0 NBA_PORT=5000 python -m engine.app_api
port: 5000
test: cd recommendation-engine && NBA_PG=$(python -c "import pgserver; print(pgserver.get_server('/tmp/nba-pg-test', cleanup_mode=None).get_uri())") python -m pytest -q tests
```

`NBA_LOCAL=1` switches the HCM login check off. It is only for a local test with no real data.

## HCM parts used
- [x] Sandbox DB schemas/tables: ClickHouse copies of project, task, beneficiary, household member, stock, stock count and boundary names. Read only.
- [x] HCM APIs (endpoints): user login check, project and project staff search (which facilities a supervisor may see), campaign search (which campaigns run today).
- [x] Boundaries / MDMS: MDMS v2 search, create and update for the rule records `HCM.NBA_RULES`.
- [x] HCM app (tenant kb) screens or flows: a rules page in the Console's campaign setup, and an insights page in the field app.

## Primary user journey
- Persona: health facility supervisor with an Android phone, before the 18:00 meeting
- Goal: know the most important problems of the facility and decide what each team does tomorrow
- Start URL: the insights page is inside the Android field app, so it has no web address
- Test login: none for the check below
- Steps:
  1. Open the insights page in the field app. The problems are sorted by severity.
  2. Open the first recommendation. It shows the place, the evidence, the limit, the action, and for how many days the problem is there.
  3. Accept each action, or reject it with a reason. Then submit the review.
  4. The next evening, see which problems are new, repeated or solved.

**State today:** the page reads our service with the login of the supervisor, and it shows the list on a real phone. The answers can be changed until Submit; after that they are final. The steps from the list to the answers and the next day are also covered by `recommendation-engine/tests/test_flow.py`.

The block below is only a check that our service starts and offers its calls. It is not the supervisor's journey.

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
| https://nbaapp-dailydozen.hack.digit.org/docs | The calls of the service, with their fields. The app uses two of them: the list and the answer |

The calls are `POST` and need the login token of a health facility supervisor. Without a valid login they answer 401, and for a facility of someone else 403.

It has lists for past days of AZT and MR-DN campaigns, made from the sandbox data.

## Demo video and deck
- Demo video (3-5 min, link): [`submission/amina-story.mp4`](https://github.com/egovernments/hcm-hackathon/blob/the-daily-dozen/submission/amina-story.mp4), 4 min 23 s
- Slide deck (link, and/or a PDF/PPTX in `submission/`): `submission/the-daily-dozen-deck.pptx`, 12 slides with speaker notes. It follows one problem from the family's doorstep to the supervisor's list, the answer and the changed rule. The examples are made up

## Data use
- The logins in the sandbox data are encrypted, and we do not decrypt them. Superset, the app and our tables show a short code for a team.
- The AI gets no names, logins or GPS points.
- A supervisor sees only the own facility. The service checks this in HCM on every call.
- The tests of the recommendation engine use made-up data. Slides and video use totals.

## Assumptions & gaps
- **No real supervisor has used it in a campaign yet.** Almost all answers so far come from our program.
- **The AI is off in the daily run on the server.** That run can only read the rules in MDMS. The AI changed rules only in the five-day run above.
- The Superset tables of our list are set to one campaign.
- Most limits of AZT, SMC and bed nets come from past campaigns. There is no past polio campaign in the data, so polio takes the AZT limits. Campaign experts must still approve all limits.
- Two rules of the starting set, planned zones and planned blocks without visits, need microplan data that we do not have.
- Counting by GPS needs the real outlines of the areas.
- At 18:00 many records are still on the phones. The engine then judges coverage up to yesterday and first names the teams that must sync.
- The app page needs a connection. It does not keep the last list on the phone, and there is no message on the phone when a new list is ready.
- We do not measure yet on how many days the list was ready before the meeting. The run log has the times for it.

## Next steps
This is our proposal, in this order.

| Step | What we do | What it needs |
|---|---|---|
| 1. Pilot | One campaign in one state, with real supervisors. Compare the list with what they decide | A state team, and experts who approve the limits |
| 2. Every campaign in Superset | Show our list for every campaign, not only for one | A campaign filter in the Superset tables |
| 3. AI in the daily run | Switch it on, with a cost limit for each day | A key in the secret store, and a service login that may change only the rules of its own campaign |
| 4. Weak network | Keep the last list on the phone, send the answers later, and show a message when the list is ready | A change in the field app |
| 5. More rules | The two rules for planned areas, and counting by GPS | Microplans and area outlines |
| 6. More states and languages | Give the actions in the language of the supervisor | Translations in HCM localization |

We will measure three numbers in the pilot: how many recommendations are accepted, how many problems are solved the next day, and on how many days the list was ready before 18:00.

## What changed since last feedback
- New: the demo video and the slide deck, in `submission/`.
- The app page now reads and saves through our service. Before, it had sample data.
- The daily run starts by itself and includes the penalty.
- The app page has filters by severity, and sends all answers with one Submit.
- Superset shows the list, the answers, the penalty, and the changes that the AI suggests.
- We ran the whole flow on five days, from the Console to the changed rules.
- The access check reads all projects of a supervisor, not only the first 100.
- New: how we use data, corrected gaps, and next steps.
