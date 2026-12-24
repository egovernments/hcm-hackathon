# FieldWatch engine

Reads one real campaign day, raises flags for unusual field activity, and lets supervisors review and close them.
Java 17, Spring Boot 3.5, Postgres.

## Run it

You need JDK 17, Maven, a Postgres database and your team's sandbox credentials.

```sh
cp .env.example .env        # fill it in; .env is ignored by git
set -a; . ./.env; set +a
mvn spring-boot:run
```

- `http://localhost:8080/fieldwatch/docs` lists every call. Call `POST /api/login` with a user from `FIELDWATCH_AUTH_USERS`,
  then use **Authorize** with the token it returns.
- `http://localhost:8080/fieldwatch/health` shows whether the campaign day has loaded (`data: ready`).

## Settings

Every setting is in [`src/main/resources/application.properties`](src/main/resources/application.properties), with its
default, like the HCM services. Nothing is fixed in the code. Change a value there, or set it in the environment without a
new image: Spring reads `fieldwatch.tuning.stock.lookback-days` from `FIELDWATCH_TUNING_STOCK_LOOKBACKDAYS` (upper case,
dots to underscores, dashes dropped). The rule thresholds are in `rules.yaml`; `FIELDWATCH_RULES_FILE=file:/path/rules.yaml`
uses another file. What the rules measure is in the folder `signals`; `FIELDWATCH_SIGNAL_FILES=file:/path/signals/*.yaml` uses another one. The campaign's numbers that can be asked about are in the folder `figures` (see [AI.md](AI.md)). Passwords, the salt and hashes never go in that file: set them in the environment only.

## Many campaigns and states in one service

One service runs `FIELDWATCH_CAMPAIGN` and any number of others beside it, of the same state or of other states:

```
FIELDWATCH_CAMPAIGNS_MORE=bb:CMP-2026-01-10-000002:2026-01-15:Africa/Lagos,aa:CMP-2026-01-20-000003:2026-01-22
```

Each entry is `tenant:campaign:day`, with its time zone at the end when it differs from `FIELDWATCH_TIMEZONE`. Empty, nothing changes.

- **Kept apart.** HCM gives each state its own schema (`MultiStateInstanceUtil`). We give each campaign one, such as `fieldwatch_bb_cmp_2026_01_10_000002`:
  its own flags, rules, users, sign-ins, clock, timers and emails. Only the web server is shared, so no query can reach another state by mistake.
- **The calls stay the same.** The token decides which campaign answers. A `tenantId` of another state is refused with `TENANT_ID_INVALID`, as before.
- **Signing in.** It is the first campaign that has the user. When a name exists in more than one, type `cm@bb` (state) or
  `cm@CMP-2026-01-10-000002` (campaign). HCM's own sign-in field `tenantId` works too.
- **Changing the campaign.** `campaign/v1/_search` lists the campaigns of the same state where the signed-in user is a campaign manager, and `campaign/v1/_open`
  gives a token for one of them without the password, because a user id has the same password in every campaign. That token ends when the first sign-in would.
- **Our database.** The engine makes a missing schema when its login may. Otherwise an admin adds it first:
  `CREATE SCHEMA fieldwatch_bb_cmp_2026_01_10_000002 AUTHORIZATION fieldwatch`. Until then that campaign is left out with an error in the log, and the others run.
- **Cost.** Each one takes up to `FIELDWATCH_CAMPAIGNS_CONNECTIONS` (3) connections to our database and holds its campaign day in memory.
- **Not yet.** All of them use the same rules file, limits, boundary levels and mail settings. A manager of two campaigns signs in to each.

The code is in `campaigns`: `CampaignEngine` starts one with Spring settings of its own, and `CampaignRouter` hands it its calls.

## Sign-in and areas

- `POST /api/login` with `{"user_id": "...", "password": "..."}` returns a token for 12 hours. Send it as
  `Authorization: Bearer <token>` on every other `/api` call. `POST /api/logout` ends it; `GET /api/me` shows the user and areas.
- Passwords are kept only as bcrypt hashes in `FIELDWATCH_AUTH_USERS`. Five wrong passwords lock the user out for 30 minutes, as egov-user does.
  Only `tester` is never locked: its password is public, so a lock would just keep judges out.
- A user sees only flags inside their areas in the `assignment` table: area `d1/` covers `d1/b1/a1/`, but `d1/b1/a1/`
  does not cover `d1/b1/a10/`. A flag outside them answers 404, as if it did not exist. A user with no areas sees nothing.
- A flag is with its field supervisor (level 1) until its time is up. Then it is **reported**: its level goes above 1, the district supervisor and
  the campaign managers can read it too, and nobody can change it. It has no `allowed_actions` then, and a change answers 403 `NOT_ESCALATED`.
- Until a flag is reported it does not exist for the people above: not in the list, by id, in groups, in live updates or in Ask FieldWatch. The
  scoreboard and the daily summary count all flags.
- Sessions live in memory, so restarting the engine signs everyone out.

## Calls in the style of the HCM services

Every address starts with `/fieldwatch`, the service's context path (`server.servlet.context-path`), as `/stock` does for HCM's
stock service. A new call leaves it out of its mapping and of `role-actions.yaml`. The older `/api` calls stay until the dashboard
has moved, and both use the same `FlagService`, so they can be mixed. `/api`, `/health` and `/docs` also answer without
`/fieldwatch` until then (`OldAddresses`).

- Always `POST`, with `RequestInfo` in the body and `tenantId` in the address. The answer has `ResponseInfo`, or `Errors`
  with a code, a message and the wrong fields in `params`.
- Names are camelCase and times are milliseconds. The keys inside `evidence` and `context` stay as they are.
- `POST /fieldwatch/user/oauth/token` signs in like HCM's user service. Its `access_token` goes into `RequestInfo.authToken`.

| Call, after `/fieldwatch` | Does |
|---|---|
| `/user/oauth/token`, `/user/_logout` | Sign in and out |
| `/supervisor/v1/_search` | The signed-in user, roles and areas, and the campaign with its `startDate` and `endDate` from HCM |
| `/campaign/v1/_search`, `/campaign/v1/_open` | The campaigns this campaign manager looks after; go to another one without the password. See [many campaigns](#many-campaigns-and-states-in-one-service) |
| `/flag/v1/_search` | List flags. With `id`, each flag comes in full. `lastChangedSince` brings only what changed |
| `/flag/v1/_update` | Move a flag with `workflow.action`, or save its `context` |
| `/flag/summary/v1/_search`, `/flag/activity/v1/_search` | Open flags per area, of those the user can read; the worker's day by hour |
| `/penalty/v1/_create` | Penalise the field supervisor who let a flag pass its time limit. District supervisor and up |
| `/analysis/v1/_create` | Check the records that arrived since the last time. Campaign manager only, see [Analyse on demand](#analyse-on-demand) |
| `/analysis/v1/_search` | How far an analysis is, what it found, and the ones before it |
| `/rule/v1/_search`, `/signal/v1/_search` | Rules with their status and history; what a rule can measure, with the allowed ranges |
| `/rule/v1/_create`, `/rule/v1/_preview`, `/rule/v1/_update` | Save a draft, try it on the loaded day, approve or pause it. Campaign manager only, and `_create` and `_update` [not while the campaign runs](#change-a-rule-while-the-engine-runs) |
| `/flag/v1/_stream` | Live updates |
| `/metrics/v1/_search` | The scoreboard in total, per rule and per area |
| `/advice/v1/_search` | What to look at before the day starts, for the user's areas |
| `/question/v1/_search`, `/question/v1/_answer` | Ask FieldWatch: a question about flags, answered from the user's own areas. See `AI.md` |
| `/case/v1/_search`, `/case/v1/_update` | Flags that belong together, as one line and one decision. Fixed rules group them (`fieldwatch.cases.*`), never the AI. Each flag keeps its own checks and history |
| `/suggestion/v1/_search`, `/suggestion/v1/_create`, `/suggestion/v1/_update` | Rules learned from a campaign: list, analyse, accept or reject. Campaign manager only |
| `/insight/v1/_search`, `/insight/v1/_update`, `/insight/v1/_create` | List AI insights, accept or reject one, start an analysis (district supervisor and up) |

Four checks protect every call: a valid token, the user's own state, a role from
[`role-actions.yaml`](src/main/resources/role-actions.yaml), and the flag's area and level. The first three are in
`RequestAccess`. The user is taken from the token only, so `userInfo` in a request changes nothing. A new call without roles
stops the engine from starting. Another roles file can be given with `FIELDWATCH_ROLE_ACTIONS_FILE=file:/config/role-actions.yaml`.

`RequestInfo`, `ResponseInfo`, `URLParams`, the log format and the correlation id come from `health-services-common`, as in the
HCM services. Its OpenTelemetry part is left out, because it needs Spring Boot 3.2. Classes log with Lombok's `@Slf4j`.

## Demo supervisors

The campaign data has no supervisors, so with `FIELDWATCH_DEMO=true` the engine makes them from all areas of the campaign.
At every start it adds the ones that are missing and keeps the numbers it gave before. If the `assignment` table holds any
other user, it changes nothing.

| User | Level | Area |
|---|---|---|
| `fs-001`, `fs-002`, ... | 1, field supervisor | One block each (an area path without its last part) |
| `ds-01`, `ds-02`, ... | 2, district supervisor | One district each |
| `cm` | 3, campaign manager | Every district |
| `tester` | 1 | The block with the most deliveries. The test login in `SUBMISSION.md` |

- They all sign in with one password whose bcrypt hash is `FIELDWATCH_DEMO_PASSWORD_HASH`. Users in `FIELDWATCH_AUTH_USERS` come first.
- Never publish that password: `cm` sees every district. List `tester` in `FIELDWATCH_AUTH_USERS` with a password of its own,
  so the login in `SUBMISSION.md` opens one block only.
- Ids are numbered, so no real area code is written to Git or a log. `GET /api/me` shows a user's areas.
- Their alerts go to `FIELDWATCH_DEMO_MAIL_TO`, or to an address that cannot receive mail when it is empty.
- To start again, empty the `assignment` table and restart.

**One small team instead.** [`db/demo-team.sql`](src/main/resources/db/demo-team.sql) replaces them with one team from the country down to
the distributors, and keeps only the flags about that team. The engine then raises no flag about anybody else. Run it once, see
[`DEPLOY.md`](../docs/DEPLOY.md).

| User | Level | Area | Below them |
|---|---|---|---|
| `national_1` | 4, campaign manager | Country | `provincial_1` |
| `provincial_1` | 3, campaign manager | State | 2 district supervisors |
| `district_1`, `district_2` | 2, district supervisor | One LGA each | 3 health facility supervisors each |
| `facility_1` ... `facility_6` | 1, field supervisor | One health facility each | 4 distributors each |
| `tester` | 1 | The same health facility as `facility_1` | |
| `distributor_01` ... `distributor_24` | No sign-in | The first four belong to `facility_1`, the next four to `facility_2`, and so on | |

A reported flag goes to the district supervisor, `provincial_1` and `national_1` at the same time.

HCM's records come to us with a pseudonym for each worker (`workerRef`), which stays the key. The API adds `workerName` when it knows a name, here
from `team_worker`, and Ask FieldWatch understands that name. The AI gets neither. In production the name would come from HCM's project staff.

- Optional: `FIELDWATCH_DEMO_LEVELS=four,three` names the boundary levels of field and district supervisors (from
  `FIELDWATCH_AREA_LEVELS`), for a state whose hierarchy differs. Unset, the rules in the table above apply.
- Login and `GET /api/me` also return `assignments`: area, level and the HCM role code (`FIELD_SUPERVISOR`,
  `DISTRICT_SUPERVISOR`, `CAMPAIGN_MANAGER` for levels 3 and 4, changeable with `FIELDWATCH_ROLES`). Access still uses the level.

## Test it

`mvn verify` runs the tests, the linter (`checkstyle.xml`) and a code analysis with security rules (SpotBugs with FindSecBugs).
Run it before every pull request; `mvn test` runs the tests only. They start their own temporary Postgres, need no
credentials and never read a real database, also not in a shell where `.env` is loaded.

GitHub does the same on every pull request into `unknown` that changes this folder, and then scans the build with Trivy, as
eGov's shared build does: a critical problem without a written reason stops it. The result is a table in the summary of the run
and in a comment on the pull request.

`.trivyignore.yaml` lists the known problems in our libraries that we accept for now, each with a reason and an end date.

## Connect the dashboard

- Sign in with `POST /api/login`, keep the returned token in memory only, and send `Authorization: Bearer <token>`
  on every other `/api` call. On a 401, show the sign-in screen again.
- A dashboard on `http://localhost` (any port) may call the API. For any other address, set `FIELDWATCH_ALLOWED_ORIGINS`.
- The engine listens on every network of the machine. On a laptop, set `SERVER_ADDRESS=127.0.0.1`, or its private network
  address to share it with the team.

## What a flag card can show

- `areaName`, beside every `areaPath`: from HCM's translated texts (`message`, modules `hcm-boundary-...`), read once after the day is
  loaded, in the language of `FIELDWATCH_AREA_NAMES_LOCALE` (`en_IN`). Null when that table is missing or may not be read; checks go on.
- `evidence.others_usual` and `others_compared`: the usual value of the other workers nearby on that day, and how many they are. Nearby
  is the smallest area around the worker with at least five others. Only for signals that read every worker (`Signal.readsEveryWorker`).
- `Activity.usualHours`: the same comparison for each hour of the day.
- `Activity.otherFlags`: the worker's newest 50 other flags inside the viewer's areas, with status and dismissal reason.
- Dismissing needs a reason. The note is optional.

## Where things are

| Package | Owner | Holds |
|---|---|---|
| `api` | Padma | The `/api` calls, flag rules (`FlagService`), allowed moves (`Move`), context fields (`ContextRules`) |
| `web` | Shivam | The calls in the style of the HCM services: models, controllers, and the checks and errors in `web.access` |
| `checks` | Ramya, Shivam | `RuleRunner` runs every rule, `ConfiguredSignal` every signal file. The other signals in `checks.signals` are still Java |
| `campaigns` | Shivam | More campaigns in the same service, of this state or others |
| `engine`, `store`, `config` | Shivam | Reading HCM's database, campaign clock, run loop, flag store, settings |
| `alerts` | Shivam | Decides which alert is due and hands it to HCM's mail service. Late flags are reported in `FindingStore` |
| `resources/rules.yaml` | Ramya | The rules and limits a new flag store starts with |
| `resources/signals` | Shivam | What the rules measure, one file for each signal. Copy `store_counts.yaml` |
| `resources/db/migration` | Shivam | Tables. Never edit a released file. New files: Padma V100 to V199, Shivam V200 to V299, Ramya V300 to V399 |

## Rules, and how to add one

One class, `RuleRunner`, runs every rule. A rule in `rules.yaml` is data only:

| Field | Meaning |
|---|---|
| `signal` | What is measured, such as `worker_spots`. A signal never decides about a flag |
| `params` | Settings of the measurement, such as `window_minutes` |
| `when` | Conditions that must all hold. The first one gives the flag its measured value and its limit |
| `skip_when` | Groups of conditions. No flag when every condition of any one group holds |
| `title`, `explanation`, `innocent_reason` | What the supervisor reads. `explanation` can use `{measured}`, `{threshold}`, a parameter or a metric of `when` |

- **Another limit, or a new rule on numbers we already measure:** no code. Use the calls below while the engine runs, or change
  `rules.yaml` and raise the version.
- **A new measurement:** no code either. Add one file to `resources/signals`, as described below, with tests just below, at and just
  above the limit. Name the evidence fields as in `EVIDENCE_LABELS` in `../fieldwatch-ui/src/utils/constants.js`, because the dashboard
  has a label for each of them.
- `RuleValidator` knows every signal's parameters, metrics and allowed ranges. The engine does not start with a rule that cannot run.

### A signal file

One class, `ConfiguredSignal`, runs every file in `resources/signals`. A file has everything about one measurement:

| Field | Meaning |
|---|---|
| `code`, `description`, `subject` | Its name for the rules, and whether it is about a `WORKER` or an `AREA` |
| `params`, `metrics` | What a rule may set and what it may compare, each with its allowed range |
| `settings` | Fixed values, such as `days_back`. A rule cannot change them |
| `hours_after_day` | Measured once, this many hours after the campaign day. Without it, measured while the records arrive |
| `read` | SELECTs on HCM's database, one after the other. Each can use the rows of those before it, as `:name::jsonb`. Read once and kept |
| `measure` | One SELECT over those rows, in our own database, so it puts no load on HCM's. It gives one row for each reading |
| `over_limit_as` | Optional name in the evidence for how many readings of the same worker or area were over the limit |

- **A row of `measure`** has `worker` or `area`, `at` in milliseconds, one column for each metric, and `evidence` as a JSON object. An evidence
  name that ends in `_at` is shown as a time. For a count, `<metric>_steps` lists when and where it went up, so the flag gets the
  time of the item that broke the limit.
- **Values in `read`:** those of `hcm.query` below, `:accounts`, the area path of every project as `unnest(:projects, :area_paths)`, `:measured_from`,
  and the file's own params and settings. **In `measure`:** `:now`, `:day_end`, `:delivered` (deliveries of each worker so far), params, settings
  and the rows of every read.
- **Privacy:** write `worker_ref(column)` for a worker's id. It is hashed inside HCM's database, and a row with any other id is refused.
- **Safety:** a file can only read, with one SELECT each. The engine does not start with a file that has a wrong name, a missing value or a default
  out of range. The files change only through a reviewed pull request, never through a call or the AI layer.
- **Still in Java:** deliveries over time, late sync, stock and repeated doses. A rule does not see the difference.

### Change a rule while the engine runs

1. `_create` saves a new version as `DRAFT`. It needs a `reason` and the version it is based on. Nothing changes for supervisors yet.
2. `_preview` runs it on the loaded day and compares it with the version in use: how many flags would go or come, and how many
   of those that go were confirmed by a supervisor. It saves nothing.
3. `_update` with `ACTIVATE` makes it run within seconds, and the version before it becomes `REPLACED`. `REJECT` closes a draft,
   `PAUSE` switches a rule off. Each needs a comment, and we keep who decided it.

- **Not while the campaign runs.** From HCM's start date to its end date (`eg_cm_campaign_details`), by the campaign clock, `_create` and `_update` answer
  400 with `CAMPAIGN_RUNNING`, so every worker is judged by the same rules. `_search` and `_preview` always work. A suggestion of the AI layer
  that the manager accepts is saved as a draft, and can be switched on after the campaign. Without dates in HCM nothing is refused.
- **Nothing is deleted.** The database refuses to delete a version or to change its content. To go back, save the older content as
  a new version. A flag that somebody opened keeps the version that raised it. One
  that nobody opened yet gets the numbers, the limit and the severity of the new version, as long as it is still over that limit.
  With another severity its deadlines start again.
- **`rules.yaml` is the starting set.** At each start the engine adds rules it does not know and versions higher than the stored
  ones. In every other case the stored version wins, and the log says so.
- **The AI layer may only suggest.** It calls `RuleService.draft` with `ProposedBy.AI`. A person approves.

### Rules of a state, in HCM's MDMS

A state can keep its own rules and limits where HCM keeps its other master data, and change them in HCM's workbench:

1. Add the schema [`mdms/FIELDWATCH.Rules.json`](src/main/resources/mdms/FIELDWATCH.Rules.json) once, with the state's `tenantId`, by a call to
   `/mdms-v2/schema/v1/_create`.
2. Add an entry for each rule that differs from `rules.yaml`. It has the same fields, all of them, and a **higher version** than the rule in use.

The engine reads them before its first check and then every `FIELDWATCH_MDMS_EVERY` (10 minutes). A new version replaces the old one, which is kept, and
`enabled: false` switches a rule off for this state. An entry that cannot run is left out with a warning in the log. When MDMS is empty or cannot be read, the rules
in use stay. They are read from HCM's table `eg_mdms_data`, with the same read-only login as all campaign data.

### What else comes from HCM's setup

| What | From |
|---|---|
| Areas of the campaign, and which area lies in which | HCM's boundaries: `boundary_relationship`, for the hierarchy the campaign names |
| Area names | HCM's localisation, `hcm-boundary-*` |
| Ages and doses of each medicine | The project type, which HCM copies from MDMS into the project |
| Targets | `project_target` |

Levels three, four and five of the boundary hierarchy make an area path. In all 28 hierarchies of the sandbox these are the levels below the country and the state,
so another state needs no setting. `FIELDWATCH_AREA_LEVELS` changes them.

## How the coverage gap check counts

`R-SKIP-01` flags an area, not a worker, when too few children were visited so far in this treatment round.

- **Target:** `project_target` with type `INDIVIDUAL`, the number of children for the whole round. An area without a target is skipped.
  A bednet campaign visits households (`beneficiaryType` in HCM's project type), so there the `HOUSEHOLD` target is used. Its teams
  finish one area before the next, so an area is judged only after `household_round_days` (10). Compared with the target for people
  on day 2, 1,791 of the 1,797 areas of a real campaign were flagged.
- **Expected by now:** a round takes `round_days` days (5), so on day 2 it is 40% of the target. Against the full target, 588 of the 591 real areas would be flagged on that day.
- **Visited:** different children with any recorded result since the round began, also absent or refused.
- All of this is in `resources/signals/area_coverage.yaml`.
- **The round's first day** comes from the records: back from the campaign day until three quiet days. HCM keeps round dates in the
  project type, but in the hackathon copy they do not match the records.
- It runs once, 12 hours after the day ends, so that phones can sync. The limits are starting values, to be agreed with the programme.

## Read HCM's database

The campaign records come from HCM's own Postgres tables, through the read-only `DATABASE_URL`. The flags are in our own
schema (`FIELDWATCH_DB_URL`), with a login that may write there, because the `DATABASE_URL` login cannot.

- `hcm.query(sql, row)` runs one SELECT in the schema of the campaign's state, so table names need no prefix.
  It can use `:tenant`, `:campaign`, `:salt`, `:day_start`, `:day_end` and `:replay_end`.
- `hcm.areas()` gives the area path of every project in the campaign. Select `projectid` (or `referenceid` for stock), look it
  up there and skip rows it does not contain. Do not join `project` in SQL: Postgres misjudges that join and it takes minutes.
- Read `project_task` and `task_resource` with `hcm.queryByAccount(sql, groupSize, row)`. Their index is on `tenantid`, `createdby`
  and `createdtime` (server time), in that order. With only the time, Postgres reads the whole table: one day of a big state
  took over a minute that way and 1.4 seconds by account. Copy the form of the query in `DeliverySource`.
- Use `HcmDatabase.ALL` when the rows of two groups cannot be added up, such as a count of different children.
- A read stops after 60 seconds, and then the database gets a minute of rest. A check that failed goes last in the next run,
  so the others still get their turn.
- Use `HcmDatabase.hashed(column, "W")` for ids, so a real id never leaves the database.
- The team shares 20 connections. Load once and keep the result; do not query on every run.

## Analyse on demand

By default the rules run by themselves. With `FIELDWATCH_ANALYSIS_ON_DEMAND=true` nothing is checked until a campaign manager asks for it:

```
POST /fieldwatch/analysis/v1/_create   "Analysis": {"tenantId", "campaignNumber"}          -> 202 with the id
POST /fieldwatch/analysis/v1/_search   "Analysis": {"campaignNumber", "id": [7]}           -> ask again every 3 seconds until it has ended
```

Phones work without a network and often sync in the evening, or on a later day. So the bookmark is the time when HCM's **server** received
a record, never the time on the phone. A visit made at 11:00 and synced at 17:15 is new for the first analysis after 17:15, and the rules
still judge it as a visit at 11:00. On one real campaign day 65% of the records had arrived by 16:00, 88% by midnight and 98% a day later.

- HCM has one task table per state, without a running number, and many records share one time. So an exact row number cannot be kept.
  Each analysis also reads the 10 minutes before the bookmark again (`FIELDWATCH_ANALYSIS_OVERLAP`), because HCM stamps a record some time
  before it is in the table. A record that is read twice raises no second flag.
- Only the workers with new records are read again, with their whole day, because a rule needs all of it. The others stay in memory.
- Stock goes by its last change, because HCM notes a receipt in the row of the shipment.
- A rule that needs the whole day has the status `WAITS_FOR_DAY_END` until then. An analysis on the next day runs it, with the late records:
  after midnight, and the one about missed families from noon on.
  A day is looked at again for 48 hours (`FIELDWATCH_TUNING_ENGINE_REPLAY_LENGTH`). Records that arrive later than that are not checked.
- The bookmark moves only when every rule ran (`COMPLETED`). After `PARTIAL` or `FAILED` the next analysis reads the same time again.
- One runs at a time. A restart ends it as `FAILED` with the code `INTERRUPTED`, and it can be started again.
- `"scope": "ALL"` reads everything again. `fromDay` begins on an earlier day. `dataUntil` is for a demo: act as if it were this time. It is never later than the real time.
- `found` and `byRule` count the whole campaign, so only the campaign manager gets them. A flag knows the analysis that raised it (`analysisId`).

## Live updates

`GET /api/stream` stays open and sends one small message for each flag that is created, reported (`escalated`) or updated, about a second
after it happens. The dashboard then loads that flag with the normal calls.

```
event:flag
data:{"id":1042,"change":"updated","status":"IN_REVIEW","row_version":2}
```

- A user hears only about flags they can read. The message has no details of the worker or the place.
- The sign-in and the areas are checked again every 15 seconds. The stream ends when the user signs out.
- It needs the `Authorization` header, which the browser's `EventSource` cannot send. Read the stream with `fetch`.
- After a lost connection, connect again and reload the list: changes in between are not repeated.
- At most 20 streams per user and 200 in total. More get 503 `TOO_MANY_OPEN`: refresh on a timer instead.
- The engine looks for changes in the audit trail (`flag_event`) once a second, only while someone is connected. HCM's database is not asked.

## Alerts and reported flags

| Severity | Email to the field supervisor | Reported when not opened | Reported when not closed |
|---|---|---|---|
| High | At once. Those raised together share one | After 30 seconds | After 4 hours |
| Medium | None | After 1 minute | At midnight, 2 days later |
| Low | None | After 2 minutes | Never |

- For now only field supervisors get emails, and only about new high flags. The email names each flag with its area, measured value and limit, and links to it and
  to the dashboard. `FIELDWATCH_ALERTS_SEVERITIES=high,medium,low` sends them about all new flags.
- A reported flag has level 2. Its district supervisor and campaign managers see it on the dashboard, and from then on everybody can only read it. The history has
  a line `ESCALATED` with the time.
- They get no email about it, unless `FIELDWATCH_ALERTS_REPORTS=true`. Then each gets one with everything that was reported to them since the last run, with area and
  field supervisor. The district supervisor is asked to follow up. A campaign manager reads "For your information". Both read that a penalty for the field
  supervisor is optional and never for a field worker (`FIELDWATCH_MAIL_REPORT_PENALTY`).
- What was not sent because of these two settings is not sent later either.
- These are the times of the demo, on a laptop and on the sandbox. `FIELDWATCH_ENVIRONMENT=production` sets 12, 24 and 48 hours, and 12 hours to close a high flag
  (`application-production.properties`).
- The times are campaign time: `FIELDWATCH_TUNING_REVIEW_HIGH`, `_MEDIUM` and `_LOW`, `_HIGH_CLOSE` and `_MEDIUM_CLOSE_DAYS`. In a replay at speed 120, 30 seconds
  on the screen are one hour, so set `1h`. With an empty `_LOW` a low flag is never reported.
- With longer times, a medium flag waits for the next full hour and a low flag for the end of the day, if that comes before it would be reported.
- Flags in a group keep their own times. `FIELDWATCH_CASES_REVIEW=1d` gives them at least a day.
- People and their areas come from the `assignment` table.
- The engine does not send email itself. It puts the message on Kafka topic `egov.core.notification.email`, and
  HCM's `egov-notification-mail` sends it. `egov-hrms` and `project-factory` send their emails the same way.
- Where Kafka cannot be reached, as on the sandbox, the engine sends to a mail server itself: `FIELDWATCH_SMTP_HOST`, `_PORT` (587), `_USERNAME`, `_PASSWORD` and `_FROM`.
  The line must be encrypted. The made-up supervisors have addresses that end in `@example.invalid`; their emails go to `FIELDWATCH_DEMO_MAIL_TO`, with
  the supervisor's name in front of the subject. When that is empty, those emails are dropped.
- Nothing is handed over until one of `SPRING_KAFKA_BOOTSTRAP_SERVERS` and `FIELDWATCH_SMTP_HOST` is set. Alerts wait in `outbox`.
- If Kafka does not accept a message, it is tried again after 1, 5 and 15 minutes, then marked `FAILED`. `SENT` means Kafka accepted it.
  What happens after that is in the log of `egov-notification-mail`.
- Retries use real time, everything else campaign time.
- Once the campaign day is over the clock goes on in real time, so a flag that nobody opens is reported after real seconds and minutes.
  After a restart it goes on from the last entry of the audit trail. `FIELDWATCH_TUNING_ENGINE_CLOCK_GOES_ON=false` holds it.
- To play a whole campaign day by day, list the days after `FIELDWATCH_DAY` in `FIELDWATCH_TUNING_ENGINE_NEXT_DAYS`, for example
  `2026-01-16,2026-01-17`, and set `FIELDWATCH_REPLAY_SPEED`. At midnight the engine loads the next day by itself and nobody has to sign in
  again. The clock waits while it loads, and it skips the days between two rounds. When the last late records of a day have
  arrived, a day later, the rules look at that day once more. Start with an empty flag database: a restart begins with the first day again.

### Penalty

`POST /fieldwatch/penalty/v1/_create` with `"Penalty": {"flagId", "tenantId", "comments"}` (comments are optional, up to 500 characters). It is for the field
supervisor who let the flag pass its time limit, never for the worker.

- A district supervisor or campaign manager of the flag's area can give it, once per flag and only for a reported flag.
- The engine finds the field supervisor: whoever has the smallest area around the flag. When two share that area, the one who worked on the flag last, or
  else the first by user id.
- The flag's status, level and `rowVersion` stay as they are. Its history gets a line `PENALIZED`, and `penalty` is on the flag when it is searched by id, also
  for the field supervisor. `supervisorName` and `givenByName` are the user ids, because we have no names of supervisors.
- Errors: `NOT_AUTHORIZED`, `NON_EXISTENT_ENTITY` (not in the user's areas), `NOT_REPORTED`, `DUPLICATE_PENALTY`, `NO_SUPERVISOR`, `MISSING_FIELD`, `INVALID_ENTITY`.

### Daily summary

Off for now. With `FIELDWATCH_SUMMARY_ENABLED=true`, each supervisor of every level gets a short email at 07:00 and 19:00 in the campaign's time zone: new flags since the last summary by severity and kind, how many were handled, and how
many are open. Flags waiting for the reader's own review are counted apart from those still with the supervisors below, and the ones that are late, due before the next
summary or reported are named first. It has counts, rule titles and the reader's own areas only, never a worker. It is sent as HTML through `egov-notification-mail`, in English only.

- It is laid out as HCM's campaign emails (`project-factory`), in the colours of HCM's screens. The banner, headings, colours, logos, help address, signature and footer are the settings `fieldwatch.mail.*` in
  `application.properties`, or environment variables such as `FIELDWATCH_MAIL_BANNER_TITLE`. `EMAIL_NOTIFICATION_ID` and `EGOV_LOGO_LINK` are read as in `project-factory`.
  An empty logo, note or help address is left out. The help address is empty until `EMAIL_NOTIFICATION_ID` is set.
- The layout is `templates/summary-mail.mustache`, which escapes every value. `SPRING_MUSTACHE_PREFIX=file:/some/folder/` takes it from another place.
- Set the times with `FIELDWATCH_SUMMARY_TIMES=07:00,19:00`. No time at all switches it off too.
- Someone with nothing new, open or handled gets no email.
- An engine takes a summary in the table `summary_mail` before it sends it, so a restart or two engines at once do not send it twice. If an engine stops halfway, the
  summary is tried again after a minute.
- After its time it may go out up to 6 hours late. If that passes too, the next one covers its flags.
- It follows the campaign clock, which goes on in real time once the campaign day is over.

To try the emails on a laptop, start a Kafka, the released `egov-notification-mail` image and a test inbox such as Mailpit. Then start
the engine with `SPRING_KAFKA_BOOTSTRAP_SERVERS` set to that Kafka.

## Rules we keep

- Real data only. Tests use small made-up records, which are never shown as results.
- Worker ids are hashed inside HCM's database. Rows stay in memory and are never saved to a file.
- No names, GPS points or child data in responses or logs.
- Use `CampaignDay.now()`, never the system time.
- Every change to a flag writes an audit row in the same transaction.
- This repository is public. Never commit passwords, data or real campaign ids.

## Deploy to the sandbox

Follow [`../docs/DEPLOY.md`](../docs/DEPLOY.md). First run `mkdir -p secrets` in this folder: git ignores it, so a new copy does not have it. Do not copy `.env.example` there: the sandbox sets `DATABASE_URL` by itself.
