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
| `/` | The supervisor screen (the frozen mock, on sample figures) |
| `/health` | Status, data source (`sample` or `clickhouse`), rules version, number of rules |
| `/api/rules` | The rules file: nine rules with thresholds, evidence, risk and actions |
| `GET /api/days/{day}` | The day: teams, recommendations with their decisions, tomorrow's plan, the plan check, plan versions |
| `GET`, `POST`, `DELETE /api/session` | Who is signed in; sign in with an HCM user name and password (checked by HCM, not kept); sign out |
| `GET /api/days/{day}/live` | Today so far: each team and person as of 14:00, the share of the field day that has passed, and the work done before the day. Read each time, not stored |
| `POST /api/days/{day}/runs` | Run the rules again. `{"include_late": true}` counts data that arrived late. Decisions are kept |
| `POST /api/days/{day}/decisions` | `{"key", "action", "note"}`. A payment exclusion also needs `"confirmed": true` |
| `DELETE /api/days/{day}/decisions?key=` | Undo a decision |
| `POST /api/days/{day}/own` | The supervisor's own recommendation: `{"what", "team", "children"}` |
| `PUT /api/days/{day}/plan` | The supervisor's changes: `{"adjust": {"T2": 10}, "moves": [{"from": "T4", "to": "T1", "n": 73}]}` |
| `POST /api/days/{day}/plan/validate` | Check a plan without saving it: problems, warnings and a better split |
| `POST /api/days/{day}/plan/confirm` | Confirm the plan as a new version. Refused while a problem stands |
| `POST /api/days/{day}/reset` | Start the day again. Sample data only; for repeating a demo |
| `GET /api/days/{day}/summary` | What went well, what went badly, what was decided and what is still open |
| `GET /api/campaign/summary` | Reach per day, each team's total, risks raised and decided, the projected finish day |

Follow-up: a decision whose action has a check time shows `follow_up.status` `waiting`. If the next run still raises the risk it becomes `no_reply` and names the next step. A decided risk that a later run no longer raises is listed under `resolved`.

Lifecycle: each recommendation has a `state` (`open`, `decided`, `waiting` or `came_back`) and a `history`: `New today`, or `Came back, day N` with the first day it was raised and what was decided the last time. A risk came back when its action got no reply, or when an earlier day already raised it and it is not decided today. The day's `came_back` is the count; the day summary lists them.

Day 1 is closed: it can be read, not changed. Day 2 is today.

With no database settings it runs on made-up sample data ([sample.py](sample.py)). With the settings below it reads the shared HCM analytics database ([clickhouse.py](clickhouse.py)): read-only, aggregates only, one campaign, one supervisor's area, one cycle. A "team" is then one sub-area under the supervisor's area, shown as Area 1, Area 2 and so on; a team's daily plan is its target divided by the days of the cycle; people appear only as a short code computed in the database. On that data six of the nine rules can fire: the tables we read hold nothing for refusals, work outside the assigned area, or another supervisor's team. The screen's figures are still the mock's in both modes. The Close-the-day screen stores decisions and plan changes through the API ([../mock/api-bridge.js](../mock/api-bridge.js)), but its figures still come from the mock. Both are the next changes in [../docs/plan.md](../docs/plan.md).

## Settings

Read from environment variables. None are needed to start.

| Variable | Use | Default |
|---|---|---|
| `PORT` | Port to listen on | `8080` |
| `CLICKHOUSE_HOST`, `CLICKHOUSE_USER`, `CLICKHOUSE_PASSWORD` | Read-only login for the shared database. All three must be set, otherwise the service runs on sample data | not set |
| `CLICKHOUSE_DATABASE` | Database name | `analytics` |
| `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, `PGPASSWORD`, `PGSSLMODE` | Read-only login for the shared Postgres database. With host, database, user and password set, the service reads real aggregates for the campaign in `campaign.json` (needs `pip install -r requirements.txt`). See [../docs/read-layer.md](../docs/read-layer.md) | not set |
| `USE_DATABASE_URL` | Set to `1` on the hackathon platform: the Postgres login is then taken from the `DATABASE_URL` the platform gives each service. Without it `DATABASE_URL` is ignored, so a plain start stays on sample data |
| `DEMO_RESET` | Set to `1` to let `POST /api/days/{day}/reset` (the screen's `/?reset=1`) clear today on real data, for rehearsing the demo. Sample data can always be reset |
| `HCM_URL`, `HCM_LOGIN_TENANT`, `REQUIRE_LOGIN`, `LOGIN_ROLES`, `HCM_CONSOLE_URL` | Sign-in with an HCM account and the link back to the HCM Console: see [hcm-integration.md](../docs/hcm-integration.md). Without `HCM_URL` there is no sign-in |
| `TODAY` | The campaign day treated as today when reading the shared database | `2` |
| `HCM_TENANT`, `HCM_CAMPAIGN`, `HCM_SUPERVISOR_AREA` | Which campaign and which supervisor's area to read. All three must be set, with the login, to leave sample data | not set |
| `HCM_CYCLE_START`, `HCM_CYCLE_DAYS`, `HCM_TODAY` | First day of the cycle, its length, and which day is today | none, `4`, `2` |
| `CAPACITY_FACTOR` | What a team can do in a day, as a share of its daily plan | `1.28` |
| `STORE_PATH` | Where the SQLite store file is kept | the system temp folder |

Never put these values in the repo.

## Test

```
python -m unittest discover -s tests
```
