# FieldWatch

Team Unknown. Use case 05: Field Activity and Anomaly Flags.

FieldWatch spots unusual field activity during a health campaign and helps the supervisor check it, act on it and close it.

_Last updated: 22 December 2026. This file separates what works now from what is planned._

## Who it is for

A field supervisor who looks after many health workers in one area. Today unusual records are easy to miss until the campaign is over.

## Journey

1. The engine finds unusual activity, such as too many deliveries in a few minutes, and raises a flag.
2. The supervisor gets an alert with a link to the flag.
3. The flag card shows what was measured, the limit, the worker's day by hour, and a possible innocent reason.
4. The supervisor starts the review and records what they found.
5. They record the action taken and close the flag, or dismiss it with a reason.
6. A high flag that nobody opens in time goes to the district supervisor.

## Try it

| Item | Value |
|---|---|
| Address | Not deployed yet |
| Test login | Not available yet |
| Code | `team-unknown/field-watch/engine` |
| Run locally | See `team-unknown/field-watch/engine/README.md` |

## Status

| Part | State |
|---|---|
| Reading a real campaign day from the sandbox ClickHouse | Works, run locally |
| Delivery rate check | Works on real data |
| Flag store with audit trail and no duplicates | Works |
| API set 1: move a flag, update its context | Works |
| API set 2: list, details, hourly activity, summary | Works |
| Six more checks | Planned, rules drafted in `rules.yaml` |
| Sign-in and access by area | Works |
| Email alerts and escalation | Works on a laptop through HCM's own `egov-notification-mail` and a test inbox. No real mail server is connected yet |
| React dashboard | Works, run locally: sign-in, flag list, flag card and every move. The map, rules, replay and scoreboard screens wait for engine calls |
| AI wording and suggested limits | Planned |
| Sandbox deployment | Planned |

## Data

- Results come from real sandbox data. The automated tests use small made-up records.
- We replay a past campaign day on a campaign clock, and checks see only records that had reached the server by then.
- Several rows exist per dose, so we keep successful ones and count each beneficiary once per worker.
- Worker ids are hashed inside ClickHouse. Names, GPS points and child data are not read.
- Rows are held in memory only. No data files or real campaign ids are in this repository.

## Fit with HCM

- Same Java and Spring Boot versions as the HCM services we checked.
- Reads HCM's own analytics tables and boundary codes.
- Tenant, campaign, day, time zone and boundary levels are settings. Limits live in a rules file, with a version kept on every flag.
- Alert emails use HCM's existing path: a message on `egov.core.notification.email`, sent by `egov-notification-mail`, unchanged.
- Planned: rules in MDMS, sign-in and boundaries from HCM.

## Tests

Run `mvn test` in the engine folder. The 16 tests cover the check's limits, the full flag cycle, refused moves, conflicting edits, filters, browser access from the dashboard, and an audit trail that cannot be changed.

Run `npm test` in the `web` folder. The 19 tests cover sign-in, read-only flags, the fields each move needs, conflicting edits, hidden evidence and hourly counts.

Ten more tests cover alert timing, digests, retries, escalation and the exact message the HCM mail service reads. We also replayed the real campaign day at high speed for one area, with the released `egov-notification-mail` image and a test inbox: all 69 alerts arrived once.

## Assumptions and gaps

- The limits are our proposals. The programme experts have not agreed them yet.
- Real data has no confirmed anomalies, so we do not claim an accuracy figure. We plan an expert review of a sample of flags.
- The campaign data has no worker-to-supervisor mapping, so we will set up our own for the demo.
- A flag is a reason to look, not proof of wrongdoing. Every rule carries a possible innocent reason.
- Only one state has been tested so far. We plan to test a second.

## Roadmap

1. Deploy the engine, then finish one full journey from a real flag to a closed one.
2. Add the remaining checks, sign-in, alerts and escalation.
3. Add the dashboard, AI wording and suggested limits from dismissal reasons.
4. After the hackathon: read HCM's live events instead of replaying a day.
