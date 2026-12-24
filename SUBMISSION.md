# FieldWatch

Team Unknown. Use case 05: Field Activity and Anomaly Flags.

FieldWatch spots unusual field activity during a health campaign and helps the supervisor check it, act on it and close it.

_Last updated: 23 December 2026, night. This file separates what works now from what is planned._

## Who it is for

A field supervisor who looks after many health workers in one area. Today unusual records are easy to miss until the campaign is over.

## Journey

1. The supervisor signs in and sees only the flags in their own area.
2. The engine finds unusual activity, such as too many deliveries in a few minutes, and raises a flag.
3. The supervisor gets an alert with a link to the flag.
4. The flag card shows what was measured, the limit, the worker's day by hour, and a possible innocent reason.
5. The supervisor starts the review and records what they found.
6. They record the action taken and close the flag, or dismiss it with a reason.
7. A high flag that nobody opens in time goes to the district supervisor, who can act on it only once it has been escalated.

## Try it

| Item | Value |
|---|---|
| Address | Dashboard: `https://fieldwatch-dashboard-unknown.hack.digit.org`, sign in with the test login below. Engine API: host `fieldwatch-unknown.hack.digit.org`, open it over HTTPS. Every call is listed at `/docs`; `/health` shows `"data":"ready"` once the day has loaded |
| Test login | User `tester`, password `fw-demo-a83a52db`. A demo supervisor of one health facility: sign in with `POST /api/login`, or in `/docs` with Authorize after signing in. A demo user, not a real person: the flags come from a real, anonymised campaign day, and worker ids are hashed. This public login is never locked; every other one is |
| Walk the journey | In `/docs`: `POST /api/login` with `{"user_id": "tester", "password": "..."}`, then choose Authorize and paste the `token` from the answer (outside `/docs`, send it as `Authorization: Bearer <token>`). Next `GET /api/flags?status=NEW`, `GET /api/flags/{id}`, and `POST /api/flags/{id}/transition` four times with the actions `START_REVIEW`, `CONFIRM`, `RECORD_ACTION` and `CLOSE`. `/docs` has a ready example for each step. Send the flag's current `row_version` each time: 1 for a new flag, then one higher after each step. `CONFIRM` also needs `context.finding`, `RECORD_ACTION` needs `context.action_type` such as `CALL`, and `CLOSE` needs `context.outcome` |
| Code | Engine `team-unknown/fieldwatch`, dashboard `team-unknown/fieldwatch-ui` |
| Run locally | See `team-unknown/fieldwatch/README.md` |

Check that it is up:

```sh
HOST=fieldwatch-unknown.hack.digit.org
curl -s "https://$HOST/health"      # {"data":"ready","status":"UP"}
curl -sL -o /dev/null -w "%{http_code}\n" "https://$HOST/docs"      # 200, the page with every call
curl -s "https://fieldwatch-dashboard-unknown.hack.digit.org/health"      # the same answer, through the dashboard
```

## Status

| Part | State |
|---|---|
| Reading a real campaign day from HCM's own Postgres tables through `DATABASE_URL` | Works on the sandbox. ClickHouse is no longer used: it is a copy of the same tables, and the day's deliveries match it exactly |
| Delivery rate check | Works on the sandbox, on a real campaign day |
| Working hours check | Works on the sandbox, on a real campaign day |
| Coverage gap check: areas where over 20% of the children expected by that day of the round were not visited. Bednets are planned per household, so an area is judged on households and only once its round should be over | Works on the sandbox, on a real campaign day. It flags 223 of 591 areas; 123 of them had no visit at all |
| Flag store with audit trail and no duplicates | Works |
| API set 1: move a flag, update its context | Works |
| API set 2: list, details, hourly activity, summary | Works |
| Sync check: records that reach the server more than 24 hours late, or not at all (worked the day before, nothing synced all day while others in the block worked) | Works on the sandbox, on a real campaign day: 237 of 2,971 workers flagged |
| Stock checks: a worker gave out or returned more of a product than they received (over 5% and at least 10 packs), or packs were neither given out nor returned after their round closed (over 20% and at least 30 packs). A return counts only once the store confirmed it | Works on a real campaign day. Read from HCM's stock and task resource tables: one pack per child's course (first dose), redoses count. 179 workers flagged for giving out more than they received, and 697 for not returning packs from an earlier round |
| Unconfirmed shipment check: stock sent to or returned by a worker that nobody confirmed within 3 days, or sent between stores and not confirmed within 7 days. Works for every product: SMC packs, azithromycin bottles and bednets. The newer app confirms with a status, the older app with a receipt carrying the same waybill | Works on a real campaign day: 846 workers and 37 store areas flagged. In most of the open shipments to workers, the worker later accepted the same product, so they look like a missed tap; the flag shows this |
| Stock on the shelf does not match the records: the stock counted by hand differs from the records by over 5% and over 10 packs. The flag is for the area, not a worker | Works on real campaign days: none on ours, 114 areas in a bednet campaign |
| One result per child and round: a child recorded again in the same round, by the same worker or another one, whatever the two results are. Only one redose after a dose is allowed. A child registered again counts too, in the same household or in a new one in the same village. One flag for both workers, on the worker who recorded the child later | Works on a real campaign day: 1,578 of 2,971 workers flagged. The sandbox needs a new deploy |
| Outside the area check | Planned, rule drafted in `rules.yaml` |
| Many homes recorded without moving: over 20 homes at one point on the map, more than half of the worker's day. Left out: blocks where most workers do this, because medicine is given at fixed points such as schools; homes that other workers registered right there, which are real neighbours; and a phone that repeated one position while the homes came at a normal pace. Homes the same worker registered at that place are no excuse | Works on a real campaign day: 90 of 2,971 workers flagged. GPS points are compared inside HCM's database |
| Ages changed just before the medicine was given: a worker changed the age of over 4 children at most 10 minutes before their dose. The app offers only the medicine for the age it has, so a changed age makes it offer the other one. HCM keeps no old birth date, so the child's dose of an earlier round shows the age before, with a month to spare. Putting an age back to what it was does not count | Works on a real campaign day: 48 of 2,971 workers flagged. In 46 of the 48 every change goes the same way, all younger or all older, and most of these workers gave none of the other medicine any more that day. Not yet on the sandbox |
| Sign-in and access by area | Works on the sandbox. Each user sees only their areas; a district supervisor can act on a flag only once it is escalated to them |
| Demo team | Works on the sandbox: one national and one provincial supervisor, two district supervisors, six health facility supervisors and 24 distributors. The engine raises flags only about them, 61 on our campaign day. The supervisors are made up, the flags are not. Without the team the engine makes one supervisor per ward and district, and raises every flag |
| Metrics: counts, dismissal rate and median times, per rule and per area, for the user's own areas | Works on the sandbox. Waiting times stay empty there, because the campaign clock stands at the end of the day |
| Analyse on demand, switched off for now: a campaign manager starts the check, and the engine reads only the records that HCM received since the last one. Phones that sync in the evening or a day later are picked up by the next analysis | Engine only. Works on a laptop, on a real campaign day: 15 seconds for the first analysis at 11:00, 17 seconds for the records that came until 18:00. The dashboard has no button for it yet |
| Fixed rules during the campaign: from HCM's start date to its end date nobody can change, approve or pause a rule, so every worker is judged by the same ones | Works in the automated tests. The sandbox needs a new deploy |
| Live updates: `GET /api/stream` tells an open dashboard which flags changed, for the user's own areas only | Works on a laptop, on a real campaign day with the clock running. The dashboard still refreshes on a timer |
| Email alerts and escalation | Works on a laptop through HCM's own `egov-notification-mail` and a test inbox, with the campaign clock running. No real mail server is connected yet, and nothing escalates on the sandbox while its clock stands still |
| Daily summary email at 07:00 and 19:00, switched off for now: new flags since the last one, what was handled, what is open and what is due, for each supervisor's own areas. Counts only, never a worker. In the look of HCM, with the banner, headings, colours and footer as settings | Works on a laptop through HCM's own `egov-notification-mail` and a test inbox, on the 61 flags of the demo team. No real mail server is connected on the sandbox yet |
| Email to the field supervisor about new high priority flags, with a link to each flag and to the dashboard. For now nobody else gets emails | Works on a laptop with made-up flags. The sandbox needs a mail server in its settings (`FIELDWATCH_SMTP_HOST`) |
| Email to district supervisors and campaign managers about flags that were not handled in time, switched off for now (30 seconds, 1 or 2 minutes in the demo; 12, 24 or 48 hours in a real campaign), with links to the dashboard. The district supervisor is asked to follow up. The campaign manager gets it for information. Both read that a penalty for the field supervisor is optional, and never for a field worker | Works on a laptop with made-up flags and a stand-in mail server. The sandbox needs a mail server in its settings (`FIELDWATCH_SMTP_HOST`) |
| React dashboard | Works on the sandbox at `https://fieldwatch-dashboard-unknown.hack.digit.org`, on the live engine: sign-in, flag list, flag card and every move. The map, rules, replay and scoreboard screens wait for engine calls |
| AI insights: patterns across flags, with a supervisor accepting or rejecting each one | Works on the sandbox with Claude (`claude-opus-5-5`), which sees only masked flags. The dashboard has no screen for it yet |
| Suggested limits and new rules after a campaign: the engine counts, an AI agent chooses from masked counts, and the campaign manager accepts or rejects. An accepted one is saved as a rule draft and starts with the next campaign | Works on a laptop, on made-up campaigns with Claude (`claude-opus-5-5`). The agent and the engine that do this are on the sandbox, but no campaign has ended there yet |
| AI agent: a separate service (`team-unknown/fieldwatch-agent`) that reads only masked data. It also writes advice for the start of the day and suggests which flags to look at first. Without it the engine uses its own texts and the usual order | Works on the sandbox with Claude (`claude-opus-5-5`): the engine sent it the masked flags of the demo team and stored its answer. The suggested order is saved but hidden until `FIELDWATCH_AGENT_SHOW_FLAG_ORDER=true` |
| Ask FieldWatch: a supervisor types a question about flags or about the campaign's numbers, such as visits, refusals and stock sent to workers. The AI reads only the masked question and picks a lookup; the engine finds the answer in the supervisor's own areas. Answers are short, and questions about anything else are refused. Ready-made questions work without AI | Works on a laptop, on made-up flags and numbers |
| Grouped flags: the engine puts flags that belong together into one group with fixed rules, and one decision is recorded on every flag in it. No AI. The dashboard does not show the groups yet | Engine only, tested on made-up flags |
| Automatic build | GitHub builds, tests and scans the part that changed, engine or dashboard, on every pull request and again after the merge |
| Sandbox deployment | Works: the engine reads HCM's Postgres. The dashboard runs next to it. Flags are kept in our own schema in the hackathon database, so they survive a redeploy |

## Data

- Results come from real sandbox data. The automated tests use small made-up records.
- We replay a past campaign day on a campaign clock, and checks see only records that had reached the server by then.
- Several rows exist per dose, so we keep successful ones and count each beneficiary once per worker.
- Worker and child ids are hashed inside HCM's database. Names, GPS points and birth dates never leave it.
- The campaign day runs from midnight to midnight in the campaign's own time zone.
- Rows are held in memory only. No data files or real campaign ids are in this repository.

## Fit with HCM

- Java 17 and Spring Boot 3, like the HCM services. We use the newest 3.5 release for its security fixes.
- Reads HCM's own tables, read only: campaigns, projects and boundaries (`eg_cm_campaign_details`, `project`, `project_address`, `boundary_relationship`), deliveries (`project_task`, `task_resource`, `project_beneficiary`, `household_member`), targets (`project_target`) and stock (`stock`, `product_variant`). Each state has the same tables in its own schema, chosen by the tenant setting.
- Tenant, campaign, day, time zone and boundary levels are settings. Limits live in a rules file, with a version kept on every flag. What is measured lives in files too: one file with the SQL and its settings per check, all run by one class. Four checks work this way, so a check like them needs no code.
- One service runs many campaigns at once, of one state or of several (`FIELDWATCH_CAMPAIGNS_MORE`). As HCM has a schema for each state, each campaign has its own schema, rules, users and clock. The calls are the same: the sign-in decides which campaign answers. A campaign manager sees all their campaigns of the state in a list and goes from one to another without signing in again.
- Alert emails use HCM's existing path: a message on `egov.core.notification.email`, sent by `egov-notification-mail`, unchanged.
- Sign-in works like HCM's egov-user and gateway: an open login call, a personal token on every other call, a 30-minute lockout, and no shared token. Users carry HCM role codes such as `FIELD_SUPERVISOR` and `DISTRICT_SUPERVISOR`.
- A state can keep its own rules and limits in HCM's MDMS (`FIELDWATCH.Rules`) and change them in HCM's workbench. A higher version there replaces ours, without a new image. Areas come from HCM's boundaries, their names from its localisation, and the ages and doses of each medicine from the project type.
- Planned: sign-in through HCM's egov-user, and supervisors from HCM project staff.

## Tests

Run `mvn verify` in the engine folder. It runs the tests, a linter and a code analysis with security rules. All of them pass, 522 today. They cover the check's limits, the full flag cycle, refused moves, conflicting edits, filters, browser access from the dashboard, an audit trail that cannot be changed, sign-in and lockout, access by area, acting only once escalated, and demo supervisors.

Ten of them cover alert timing, digests, retries, escalation and the exact message the HCM mail service reads. We also replayed the real campaign day at high speed for one area, with the released `egov-notification-mail` image and a test inbox: all 69 alerts arrived once.

About 30 of them read a small made-up HCM database: day limits, duplicates, other campaigns, missing boundary levels and refused writes. Eleven check the metrics: totals, per rule and per area, medians, and only the signed-in user's areas. Fifteen check late and missing syncs, including that a quiet block is a rest day, not a missing sync. More than 30 check stock: each limit, returns and whether the store confirmed them, a product never issued, stock not yet accepted, stock in the bag during a round, when a round closes, shipments nobody confirmed on each route, the older app's waybill receipts, a CDD receiving by scanning the store's QR code (field app v2.1), and reading HCM's stock and task resource tables.

One test runs the whole engine, with the real rules file, on a made-up campaign of 31 cases with known answers. Each limit has a case just over it, which must be flagged, and one just under it, which must not.

We also test the tests: a tool breaks the check classes in 422 small ways, one at a time. The tests notice 401 of them (95%). The others mostly lead to the same flags.

The newest ones cover the run loop when a database is away, the working hours limit, deadlines, what anyone can do without signing in, and requests that are too large or malformed.

Run `npm test` in the `fieldwatch-ui` folder. The 19 tests cover sign-in, read-only flags, the fields each move needs, conflicting edits, hidden evidence and hourly counts.

## Security

- Only `/health` and the sign-in call are open. A test walks through every call and fails if another one opens.
- Every query uses bound values. Requests over 64 KB are not read. Logs hold counts only, no names, areas or addresses.
- We scan the built engine with Trivy, with the settings of eGov's shared build. On 22 December nothing of high severity was left and three known problems in Spring remained: two critical, one medium. Only Spring Boot 4 fixes them. The two critical ones need web views, which the engine does not have. `team-unknown/fieldwatch/.trivyignore.yaml` lists both with the reason and an end date, in eGov's own format; eGov's build accepts the first one in the same way.

## Assumptions and gaps

- The limits are our proposals. The programme experts have not agreed them yet.
- Real data has no confirmed anomalies, so we do not claim how many flags are real problems. We plan an expert review of a sample. What we did check is that the engine applies its rules correctly: we wrote every rule a second time in SQL and compared the two flag by flag, on the busiest day of 16 campaigns. That showed that the engine stopped on most big states. With the fix, all six rules run on each of the 16, and all 19,302 flags match: same worker, same area, same value. Both sides follow the same written rules, so this shows that the rules are applied correctly, not that the limits are right.
- The campaign data has no field or district supervisor roles, so the demo makes its own from the campaign's areas: one field supervisor per block, one district supervisor per district and one campaign manager.
- The sandbox runs one campaign. Our login there may not create a schema, so an admin has to add one for each further campaign. Several at once are tested on our own database with real campaigns of two states.
- A flag is a reason to look, not proof of wrongdoing. Every rule carries a possible innocent reason.
- A campaign whose stock is counted in another unit than its doses, such as azithromycin in bottles and millilitres, gets no flags for given-out versus received stock. HCM does not hold the bottle size. Unconfirmed shipments are still flagged for it.
- No state in the sandbox has rules of ours in MDMS yet, because we may only read there. That part is tested on a made-up HCM database. We read MDMS and boundaries from HCM's tables, not through its services.
- An older-app return carries no waybill, so it cannot be matched to its receipt and is not checked for confirmation.
- With field app v2.1 a CDD can receive stock by scanning the store's QR code. The app then saves a receipt that names the dispatch but leaves the dispatch itself in transit. The stock checks count such a dispatch as received, as the app does. None of the 16 states in the sandbox has data from v2.1 yet, so this is tested on made-up records only.

## Roadmap

1. Finish one full journey from a real flag to a closed one on the sandbox dashboard.
2. Add the outside the area check, and connect a real mail server.
3. Show the AI insights in the dashboard, and suggest limits from dismissal reasons.
4. After the hackathon: read HCM's live events instead of replaying a day.
