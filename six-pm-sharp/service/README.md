# Service

The Supervisor Next Best Action service. Standard library only, so there is nothing to install.

## Run

From the `six-pm-sharp` folder:

```
python -m service
```

Then open `http://localhost:8080/`. With Docker:

```
docker build -t six-pm-sharp .
docker run -p 8080:8080 six-pm-sharp
```

## What it does today

| Path | Returns |
|---|---|
| `/` | The supervisor screen. On sample data it shows the frozen mock's figures; with a database login its four views show the API's figures |
| `/health` | Status, data source (`sample`, `postgres` or `clickhouse`), rules version, number of rules |
| `GET /api/stamp` | Two numbers: when the service started and when anything was last stored. An open page asks every 15 seconds and reads everything again when they change ([../mock/fresh.js](../mock/fresh.js)), so two people on the same campaign see each other's decisions without reloading |
| `/api/rules` | The rules file: nine rules with thresholds, evidence, risk and actions |
| `GET /api/days/{day}` | The day: teams, recommendations with their decisions, tomorrow's plan, the plan check, plan versions. Recommendations are ranked: each has a `rank` and what is `at_stake` (a number and its unit); the order is severity, then the number at stake. Each team in the plan has a `next` list: what it does tomorrow, in plain words |
| `GET`, `POST`, `DELETE /api/session` | Who is signed in; sign in with an HCM user name and password, or with the login the HCM Console already holds (`{"token", "user"}`); both are checked by HCM and not kept; sign out |
| `GET /api/days/{day}/live` | During the day: each team and person as of 14:00, the share of the field day that has passed, and the work done before the day. Read each time, not stored. Small counts are not sent: a person's count above 0 and below 5 (`SMALL` in [live.py](live.py), assumed) comes as `small: true` with no number, the other people of that team come as `hidden: true` so it cannot be worked out from the team total, zero and team totals stay exact; the silent person estimate follows the same limit |
| `POST /api/days/{day}/runs` | Run the rules again. `{"include_late": true}` counts data that arrived late. Decisions are kept |
| `POST /api/days/{day}/decisions` | `{"key", "action", "note"}`. A payment exclusion also needs `"confirmed": true` |
| `DELETE /api/days/{day}/decisions?key=` | Undo a decision |
| `POST /api/days/{day}/own` | The supervisor's own recommendation: `{"what", "team", "children"}` or `{"what", "up"}`. One addressed to a team is stored at once as a notice for the team and the health facility supervisor |
| `PUT /api/days/{day}/plan` | The supervisor's changes: `{"adjust": {"T2": 10}, "moves": [{"from": "T4", "to": "T1", "n": 73}]}` |
| `POST /api/days/{day}/plan/validate` | Check a plan without saving it: problems, warnings and a better split |
| `POST /api/days/{day}/plan/confirm` | Confirm the plan as a new version. Refused while a problem stands |
| `/rules.html` | Rules for this campaign: on/off, thresholds, reset, and the hourly alerts ([../docs/rules-catalogue.md](../docs/rules-catalogue.md)) |
| `GET /api/rules/config`, `PUT /api/rules/config/{rule}`, `POST /api/rules/config/reset` | The rule set of the campaign's type; switch a rule off or change a threshold for this campaign; back to the default |
| `POST /api/days/{day}/check`, `GET /api/days/{day}/alerts` | The hourly check as of an hour, and the alerts it raised for the supervisor |
| `POST /api/days/{day}/reset` | Start the day again, for repeating a demo. Always allowed on sample data; on real data only with `DEMO_RESET=1` |
| `/team-plans.html` | One card a team for the next day: target, capacity and the ranked lines the team gets. `?day=N` shows the plan made on Day N. Reads `GET /api/days/N`: `plan.teams`, `plan.published` (with `not_synced`) and `plan.new_data` ([../docs/late-data-and-versions.md](../docs/late-data-and-versions.md)) |
| `/plan.html`, `GET /api/plan` | The plan before Day 1: each team's people, capacity and stock, the open points with what to do, a suggested day plan and the planned schedule ([../docs/plan-before-day-1.md](../docs/plan-before-day-1.md)) |
| `POST`, `DELETE /api/campaign/extension` | Add days to the campaign (`{"days", "reason"}`) or take the last extension back. The target stays; what is left is spread over the days left ([../docs/extension-and-handover.md](../docs/extension-and-handover.md)) |
| `GET /api/days/{day}/notices?to=`, `POST /api/days/{day}/notices/seen` | The notices: those written when a plan is confirmed (one for the health facility supervisor and one for each team) and the messages sent to a team during the day (version 0) |
| `DELETE /api/days/{day}/own?key=` | Remove one of the supervisor's own recommendations |
| `GET /api/campaign/clock`, `POST /api/campaign/clock {"day": 3}` | Which day is today and where it comes from. With `DEMO_RESET=1` the planner can move today to another campaign day, or back (`{}`); no data is changed |
| `GET /api/practice`, `POST /api/practice/plan`, `/today`, `/next`, `/restart` | The practice campaign, with `PRACTICE_CAMPAIGN=1`: pick the situations before Day 1 and for a day (`{"situations": [...]}`), start the next day, start again (a testing tool; it has no page) |
| `GET /api/areas` | The health facility areas of the main campaign (keys and names only), for everyone signed in. Another area of the same campaign can be opened by the one who only sees the confirmed plan; another campaign cannot |
| `/campaigns.html`, `GET /api/campaigns`, `/api/c/{campaign}/...` | The campaigns the service knows, and every route above for one of them |
| `/rule-sets.html`, `GET /api/rules/types`, `PUT /api/rules/types/{type}` | The rule set of each campaign type. Only a user with one of `ADMIN_ROLES` can change one |
| `GET /api/days/{day}/summary` | What went well, what went badly, what was decided and what is still open |
| `GET /api/campaign/summary` | Reach per day, each team's total, risks raised and decided, the projected finish day. Days and teams are as of each day's own run; the campaign total also counts records that arrived after a day's run (`arrived_later`) |

Follow-up: a decision whose action has a check time shows `follow_up.status` `waiting`. If the next run still raises the risk it becomes `no_reply` and names the next step. A decided risk that a later run no longer raises is listed under `resolved`.

Lifecycle: each recommendation has a `state` (`open`, `decided`, `waiting` or `came_back`) and a `history`: `New today`, or `Came back, day N` with the first day it was raised and what was decided the last time. A risk came back when its action got no reply, or when an earlier day already raised it and it is not decided today. The day's `came_back` is the count; the day summary lists them.

Day 1 is closed: it can be read, not changed. Day 2 is today.

With no database settings it runs on made-up sample data ([sample.py](sample.py)). There are two real sources, both read-only and aggregates only:

- **Postgres** (the demo source, [../docs/read-layer.md](../docs/read-layer.md)): the campaign, ward and six teams in `campaign.json`. Seven of the nine rules can fire: missed children and another team working in the area are not read.
- **ClickHouse** (the fallback, [clickhouse.py](clickhouse.py)): one campaign, one supervisor's area, one cycle. A "team" is one sub-area under the supervisor's area, shown as Area 1, Area 2 and so on; a team's daily plan is its target divided by the days of the cycle. Six of the nine rules can fire. During the day is not built on this source.

Postgres is used when both logins are set. People appear only as a short code computed in the database.

On a real source the screen's views (During the day, End of day, Day summary, Campaign summary) draw the API's figures, and decisions and plan changes are stored through the API ([../mock/api-bridge.js](../mock/api-bridge.js)). On sample data decisions and plan changes are also stored through the API, but the figures and wording on screen are the mock's.

## Messy data

What the Postgres read layer ([read.py](read.py)) does with data that is not clean. The two campaigns set up here had none of these on the day this was checked (no deleted rows, no record sent twice, no record without a locality), so the first three rows are covered by unit tests ([../tests/test_read.py](../tests/test_read.py)), not by real cases.

| Kind of mess | What the service does |
|---|---|
| The same record sent twice | Counted once. Every count of records counts distinct client reference ids (the record's own id when it has none). If the two copies carry different statuses, each status counts it once |
| Deleted rows | Skipped. Every query on the task table has `NOT COALESCE(isdeleted, false)`; a row where the flag is empty counts as not deleted |
| A record with no address, or an address with no locality | Kept in the team's figures and in the day's outcomes. The day says how many under "Not checked on this data": "N records have no area and are counted for the team only." Refusals among them are shown under "area not recorded" |
| A locality that is not in the boundary hierarchy | Not dropped: the service does not join to the hierarchy, so the record is counted and its place is shown by its code. The service does not check whether a code is in the hierarchy, so it cannot say that one is missing |
| GPS point with no longitude | No effect. The service reads no coordinates: places come from the locality code only |
| Test campaigns | Never picked up. A campaign is read only when a campaign file names its team project ids; every query is limited to those ids and to the campaign's days |

Not covered: the stock and out-of-area figures come from prepared views (`marts`), and their own handling of deleted or repeated rows is not checked here. "During the day" ([live.py](live.py)) skips deleted rows and counts a record sent twice once, the same way.

## Settings

Read from environment variables. None are needed to start.

| Variable | Use | Default |
|---|---|---|
| `PORT` | Port to listen on | `8080` |
| `CLICKHOUSE_HOST`, `CLICKHOUSE_USER`, `CLICKHOUSE_PASSWORD` | Read-only login for the shared database. All three must be set, otherwise the service runs on sample data | not set |
| `CLICKHOUSE_DATABASE` | Database name | `analytics` |
| `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, `PGPASSWORD`, `PGSSLMODE` | Read-only login for the shared Postgres database. With host, database, user and password set, the service reads real aggregates for the campaign in `campaign.json` (needs `pip install -r requirements.txt`). See [../docs/read-layer.md](../docs/read-layer.md) | not set |
| `USE_DATABASE_URL` | Set to `1` on the hackathon platform: the Postgres login is then taken from the `DATABASE_URL` the platform gives each service. Without it `DATABASE_URL` is ignored, so a plain start stays on sample data |
| `CAMPAIGN_TYPE` | Which prepared rule set the campaign gets: `SMC`, `AZT`, `BEDNET` or `IRS`. Empty: the type in the campaign file, else the default set |
| `HOURLY_CHECK` | Set to `1` to run the hourly check for today in the background, on the hour. Without it the check runs only when the rules page asks for it |
| `DEMO_RESET` | Set to `1` to let `POST /api/days/{day}/reset` (the screen's `/?reset=1`) clear today on real data, for rehearsing the demo. Sample data can always be reset |
| `HCM_URL`, `HCM_LOGIN_TENANT`, `REQUIRE_LOGIN`, `LOGIN_ROLES`, `HCM_CONSOLE_URL` | Sign-in with an HCM account and the link back to the HCM Console: see [hcm-integration.md](../docs/hcm-integration.md). Without `HCM_URL` there is no sign-in |
| `PRACTICE_CAMPAIGN` | Set to `1` to add the practice campaign: made-up data, one day at a time, for trying out situations | not set |
| `ADMIN_ROLES` | HCM roles that may change the rule set of a campaign type. Empty: nobody can | not set |
| `PLANNER_ROLES` | HCM roles that prepare and confirm the plan. Another signed-in user sees only the confirmed plan. Empty: every signed-in user prepares | not set |
| `TODAY` | A campaign day to treat as today, for a demonstration on a campaign that is over. Without it, today comes from the campaign's dates and the calendar (India time): Day 1 before the start, the last day after the end | from the dates |
| `HCM_TENANT`, `HCM_CAMPAIGN`, `HCM_SUPERVISOR_AREA` | Which campaign and which supervisor's area to read. All three must be set, with the login, to leave sample data | not set |
| `HCM_CYCLE_START`, `HCM_CYCLE_DAYS`, `HCM_TODAY` | First day of the cycle, its length, and which day is today | none, `4`, `2` |
| `CAPACITY_FACTOR` | What a team can do in a day, as a share of its daily plan | `1.28` |
| `STORE_PATH` | Where the SQLite store file is kept | the system temp folder |

Never put these values in the repo.

## Test

```
python -m unittest discover -s tests
```
