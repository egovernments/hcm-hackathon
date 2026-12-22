# FieldWatch

Team Unknown. Use case 05: Field Activity and Anomaly Flags.

FieldWatch spots unusual field activity during a health campaign and helps the supervisor check it, act on it and close it.

_Last updated: 22 December 2026. This file separates what works now from what is planned._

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
| Address | Engine API: https://api-unknown.hack.digit.org. Every call is listed at `/docs`; `/health` shows `"data":"ready"` once the day has loaded |
| Test login | User `tester`, password `fw-demo-a83a52db`. A demo field supervisor for one block: sign in with `POST /api/login`, or in `/docs` with Authorize after signing in. Demo users only, on synthetic data |
| Walk the journey | In `/docs`: `POST /api/login`, then `GET /api/flags`, `GET /api/flags/{id}`, `POST /api/flags/{id}/transition` with `START_REVIEW`, `CONFIRM`, `RECORD_ACTION` and `CLOSE` |
| Code | `team-unknown/field-watch/engine` |
| Run locally | See `team-unknown/field-watch/engine/README.md` |

## Status

| Part | State |
|---|---|
| Reading a real campaign day from HCM's own Postgres tables through `DATABASE_URL` | Works on the sandbox. ClickHouse is no longer used: it is a copy of the same tables, and the day's deliveries match it exactly |
| Delivery rate check | Works on real data |
| Working hours check | Works on real data. The sandbox gets it with the next deploy |
| Flag store with audit trail and no duplicates | Works |
| API set 1: move a flag, update its context | Works |
| API set 2: list, details, hourly activity, summary | Works |
| Five more checks | Planned, rules drafted in `rules.yaml` |
| Sign-in and access by area | Works on the sandbox. Each user sees only their areas; a district supervisor can act on a flag only once it is escalated to them |
| Demo supervisors | Works on the sandbox: one per block and district, and a campaign manager, made from the campaign's areas |
| Metrics: counts, dismissal rate and median times, per rule and per area, for the user's own areas | Works in tests. On the sandbox after the next `api` redeploy |
| Email alerts and escalation | Works on a laptop through HCM's own `egov-notification-mail` and a test inbox. No real mail server is connected yet |
| React dashboard | Works, run locally: sign-in, flag list, flag card and every move. The map, rules, replay and scoreboard screens wait for engine calls |
| AI wording and suggested limits | Planned |
| Sandbox deployment | Works: the engine, reading HCM's Postgres, and its own Postgres for flags. The dashboard is not deployed yet |

## Data

- Results come from real sandbox data. The automated tests use small made-up records.
- We replay a past campaign day on a campaign clock, and checks see only records that had reached the server by then.
- Several rows exist per dose, so we keep successful ones and count each beneficiary once per worker.
- Worker ids are hashed inside HCM's database. Names, GPS points and child data are not read.
- The campaign day runs from midnight to midnight in the campaign's own time zone.
- Rows are held in memory only. No data files or real campaign ids are in this repository.

## Fit with HCM

- Same Java and Spring Boot versions as the HCM services we checked.
- Reads HCM's own tables, read only: `project_task`, `project`, `project_address`, `eg_cm_campaign_details` and `boundary_relationship`. Each state has the same tables in its own schema, chosen by the tenant setting.
- Tenant, campaign, day, time zone and boundary levels are settings. Limits live in a rules file, with a version kept on every flag.
- Alert emails use HCM's existing path: a message on `egov.core.notification.email`, sent by `egov-notification-mail`, unchanged.
- Sign-in works like HCM's egov-user and gateway: an open login call, a personal token on every other call, a 30-minute lockout, and no shared token. Users carry HCM role codes such as `FIELD_SUPERVISOR` and `DISTRICT_SUPERVISOR`.
- Planned: rules in MDMS, sign-in through HCM's egov-user, and supervisors from HCM project staff.

## Tests

Run `mvn test` in the engine folder. All 61 tests pass. They cover the check's limits, the full flag cycle, refused moves, conflicting edits, filters, browser access from the dashboard, an audit trail that cannot be changed, sign-in and lockout, access by area, acting only once escalated, and demo supervisors.

Ten of them cover alert timing, digests, retries, escalation and the exact message the HCM mail service reads. We also replayed the real campaign day at high speed for one area, with the released `egov-notification-mail` image and a test inbox: all 69 alerts arrived once.

Nine of them read a small made-up HCM database: day limits, duplicates, other campaigns, missing boundary levels and refused writes. Ten more check the metrics: totals, per rule and per area, medians, and only the signed-in user's areas.

Run `npm test` in the `web` folder. The 19 tests cover sign-in, read-only flags, the fields each move needs, conflicting edits, hidden evidence and hourly counts.

## Assumptions and gaps

- The limits are our proposals. The programme experts have not agreed them yet.
- Real data has no confirmed anomalies, so we do not claim an accuracy figure. We plan an expert review of a sample of flags.
- The campaign data has no field or district supervisor roles, so the demo makes its own from the campaign's areas: one field supervisor per block, one district supervisor per district and one campaign manager.
- A flag is a reason to look, not proof of wrongdoing. Every rule carries a possible innocent reason.
- Only one state has been tested so far. We plan to test a second.

## Roadmap

1. Deploy the dashboard next to the engine, then finish one full journey from a real flag to a closed one.
2. Add the remaining checks, starting with late sync, and connect a real mail server.
3. Add the dashboard, AI wording and suggested limits from dismissal reasons.
4. After the hackathon: read HCM's live events instead of replaying a day.
