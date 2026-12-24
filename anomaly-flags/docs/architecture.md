# Architecture

Describes the code on branch `niramaya-final-release` (code commit `f22203a1`). Related: [setup and operations](setup-and-operations.md), [API reference](api-reference.md),
[Level 2 status](level-2-status.md).

## 1. What runs today

One Python process (FastAPI) with a SQLite database, replaying a synthetic campaign day.

```
 app/seed.py: synthetic day (deterministic, fixed random seed)
        |
        v
 events_source  --- app/replay.py releases rows when the simulated clock reaches received_ts --->  events
                                                                                                    |
                                                                                 app/engine.py: 7 rules
                                                                                                    v
                        app/alerts.py  <----- new flag ----->  flags + audit  -----> investigation queue
                        outbox (+ SMTP / webhook)                     |                     |
                                                                      |      app/evidence.py -> app/investigator.py
                                                                      v                     v
                                            app/main.py: HTTP API <------------------ investigations
                                                      |
                                                      v
                                     static/: browser dashboard (polls every 2 s)
```

This is **not live HCM ingestion**. Nothing reads from HCM, and the engine does not read the PostgreSQL data platform.

## 2. Components

| File | Responsibility |
|---|---|
| [app/main.py](../app/main.py) | HTTP API, security headers, authentication dependency, team scoping, static page |
| [app/config.py](../app/config.py) | Settings from environment variables; campaign constants (date, shift) and the one campaign time-zone helper |
| [app/db.py](../app/db.py) | SQLite schema, atomic transactions, rollback of failed writes, provenance check |
| [app/seed.py](../app/seed.py) | Synthetic users, teams, workers, households, events, default rules, planted anomalies |
| [app/replay.py](../app/replay.py) | Start-up preparation, simulated clock, event release, demo reset |
| [app/engine.py](../app/engine.py) | The seven checks and flag creation (flag, audit row and queued alerts in one transaction) |
| [app/records.py](../app/records.py) | Which stored values can be relied on: timestamp, position and stock checks that quarantine a bad record |
| [app/visibility.py](../app/visibility.py) | What one team may see of another team's duplicate-beneficiary match |
| [app/workflow.py](../app/workflow.py) | Flag status transitions, comments, rule editing and validation |
| [app/alerts.py](../app/alerts.py) | Message delivery to the person responsible |
| [app/evidence.py](../app/evidence.py) | Builds a pack of numbered facts and missing-data statements for one flag |
| [app/investigator.py](../app/investigator.py) | Template-based explanation of a pack, with a validator and a safe fallback |
| [app/investigation_service.py](../app/investigation_service.py) | In-memory queue, one worker thread, versioned results |
| [app/auth.py](../app/auth.py) | In-memory session tokens and login rate limiter |
| [app/metrics.py](../app/metrics.py) | Timing, dismissal and accuracy figures, computed per request |
| [static/](../static/) | Dashboard in plain JavaScript with a Leaflet map |
| [data-platform/](../data-platform/README.md) | Separate PostgreSQL snapshot tooling, not used by the engine |

### Investigations: templates, with an optional AI explanation

Detection is deterministic rules. `app/investigator.py` fills fixed templates with values from the evidence pack; there is no
model and no network call. This is what runs for every flag.

`app/llm_investigator.py` can add an explanation written by Claude. It is off unless `NIRAMAYA_AI_ENABLED=1` and runs only when the
person responsible asks for it:

- it receives the rule, its thresholds, the flag title and the numbered fact statements; no raw rows, coordinates, supervisor or
  contact details. Fact statements do contain worker, household and child codes, so it refuses any database not marked synthetic;
- it cannot read the database or change a flag, and runs on the investigation worker with no lock held;
- its answer must pass the validator used for the templates: numbers must come from the cited facts, wording must be cautious, and
  accusations are refused;
- on any failure (timeout, refusal, bad answer, daily token limit, repeated errors) the rule-based result is stored and the
  reason is shown. The dashboard labels AI text.

It has been tested with a fake client only. No request has been made to the real service.

## 3. Rules

| Rule | Severity | Default parameters | Fires when |
|---|---|---|---|
| `ODD_HOURS` | MEDIUM | `day_start` 07:00, `day_end` 19:00 | any delivery falls outside the window |
| `RATE` | HIGH | `max_per_minute` 8 | that many or more deliveries fall in one calendar minute |
| `GEOFENCE` | MEDIUM | `radius_factor` 1.0, `min_events` 2 | enough deliveries in one hour lie outside the assigned circle |
| `LOAD_MISMATCH` | HIGH | `tolerance_pct` 10 | issued differs from delivered plus returned by more than the tolerance |
| `DUPLICATE_BENEFICIARY` | MEDIUM | `include_same_worker` true | one beneficiary has two or more successful deliveries in the same cycle |
| `DOWN_SYNC` | LOW | `max_gap_minutes` 60 | no sync for that long during the shift |
| `COVERAGE_GAP` | MEDIUM | 25 % by 12:00, 60 % by 15:00, `grace_minutes` 10 | visited share of assigned households is below the checkpoint |

`COVERAGE_GAP` is suppressed for a worker who is offline at the checkpoint, because the data would be incomplete.

Each candidate has a unique `dedupe_key`, so re-evaluation does not create the same flag twice. Behaviour that follows from this
is listed under [known limitations](level-2-status.md#known-limitations).

## 4. Flag lifecycle

```
OPEN -> IN_REVIEW -> VALIDATED -> ACTION_TAKEN -> CLOSED
  \________\--> DISMISSED (needs a reason)
OPEN or IN_REVIEW --> SUPERSEDED (by the system, when a rule change means the condition no longer matches)
```

Only the person responsible moves a flag: the team's supervisor, or the manager if the rule says so (`acts_role`). Each move and each comment writes an `audit` row. Investigations never change a
flag's status, and no endpoint changes a worker's record.

## 5. Database

### Current: SQLite

Path from `DB_PATH` (default `data/niramaya.db`), in WAL mode, one shared connection guarded by a lock.

| Group | Tables |
|---|---|
| Reference data | `users`, `teams`, `workers`, `households`, `rules` |
| Events | `events_source` (the whole synthetic day), `events` (released so far) |
| Application history | `flags`, `audit`, `dismissals`, `investigations`, `outbox`, `config_audit`, `access_log` |
| Demo and provenance | `planted` (ground truth for accuracy), `app_meta` |

**Start-up never deletes records.** `Replay.prepare()` decides from the data and the `app_meta` marker:

| Database found | Result |
|---|---|
| Empty, or marked `synthetic` with no records | Seeded once with the synthetic day |
| Marked `synthetic`, with records | Kept; replay resumes at the last released event |
| Records but no marker (older version) | Kept, with a warning; cannot be reset from the app |
| Any other marker or metadata | `ProvenanceError`; the service does not start and changes nothing |

Seeding and the demo reset each run as one transaction, so a failure leaves the previous database intact. A database is
"empty" only if **every** table (found in the database itself, except the provenance marker) holds no rows.

**Writes are atomic.** These each commit together or not at all: a new flag with its creation record and queued alerts; a status
change with its audit row (and dismissal record); a rule edit with the flags it creates or supersedes and its configuration-log
row. A failed write outside a transaction is rolled back, so it cannot leave a lock on the file or be committed by a later write.
Hooks of a new flag run only after the transaction commits and the delivery worker is woken then; unsent alerts stay `pending` or `failed` in the outbox
and are retried (see [setup](setup-and-operations.md#4-alert-delivery)).

**The marker still does not protect real rows added later to a synthetic database:** the reset would delete them. See
[data safety](level-2-status.md#known-limitations).

### Time and data model

Locked defaults (T04). Decisions D1 to D8 are the numbering of the T04 assessment.

| Decision | Default | State |
|---|---|---|
| D1 time zone | one named zone from `app/config.py`, `Asia/Kolkata` (IANA `zoneinfo`; an equivalent fixed UTC+05:30 only if the machine has no tz database) | implemented |
| Time unit | every instant is epoch seconds (SQLite `REAL`, a float); API fields stay epoch seconds | implemented |
| D3 boundaries | a day is the half-open interval `[start, end)`: the start belongs to it, the end does not (`in_campaign_window`) | defined and tested; **not yet enforced** on events |
| D4 bad timestamps | NULL, NaN, non-numeric, zero, negative and millisecond-epoch (> 1e11) values are quarantined per row and reported; the other records of that run are evaluated normally | implemented |
| D5 PostgreSQL type | `DOUBLE PRECISION` epoch seconds | **planned** with the PostgreSQL port |
| D6 labelling | `data_class` (from the database marker) and `timezone` in `/api/state` and `/api/metrics` | implemented |
| D8 API compatibility | additive only; existing fields and epoch values never change, so the React dashboard keeps working | implemented |
| D2 which HCM field is the device event time | **provisional**: to be confirmed on real HCM data; nothing in the code depends on a choice yet | open |
| D7 multi-day evaluation and rule changes | **deferred to T09** | not started |

The data label comes from the one database-wide marker. There is no per-record source label yet, so a synthetic and an imported
record in one database could not be told apart: do not mix them (a T05 requirement).

The dashboard's first tab is *Replay*, and its footer says it is a synthetic replay. The "simulated" clock (`sim_now`,
`*_sim` fields) is replay time, not real time.

### Planned: PostgreSQL (not implemented for the engine)

[data-platform/](../data-platform/README.md) defines schemas `src` (imported snapshot), `app` (engine data) and `meta`
(migration ledger), with a restricted role for the loader and one for the engine. Its extraction and loading code has not been
run against the HCM source. The migrations create **no tables in `app`**, and the engine has no PostgreSQL driver. Still needed:
application tables, a port of the engine, and an adapter that turns `src` rows into engine events.

## 6. Threads and state

| Thread | Work |
|---|---|
| Request handlers | API calls |
| Replay | Every 0.5 s releases due events and evaluates the rules. When paused (speed 0) it releases none |
| Alert delivery worker | Its own thread. Sends queued alerts and retries unsent ones; it takes the database lock only for short reads and writes, never while it talks to a gateway |
| Investigation worker | Takes one job at a time from an in-memory queue |

Sessions, the login limiter, the investigation queue and the replay speed live in memory. Run **one process only**: nothing
enforces it, and `WEB_CONCURRENCY` can make uvicorn start several workers. Alerts are queued with the flag; a separate
delivery thread sends them, so a slow mail server or webhook delays neither detection nor the API.

## 7. Access and privacy

- Every data endpoint needs a session token; see the [API reference](api-reference.md#authentication).
- Flag and worker lists are limited to the supervisor's teams. The manager sees all teams.
- **Team isolation is verified on synthetic SQLite.** A `DUPLICATE_BENEFICIARY` match can span two teams. The flag goes to the
  later worker's supervisor, who is told only that a matching record may exist (`cross_team_match`): not the worker, household,
  time or location of the other team's delivery. The stored evidence stays complete and only the manager sees it all. This is
  tested; it was fixed in `3e9ace52`.
- Team scoping is enforced in Python only; SQLite has no row-level security.
- Workers are codes such as `W-07`. The demo accounts carry placeholder contact details.
- Opening a flag's detail writes an `access_log` row. The state and investigation endpoints do not.
- Responses set `nosniff`, frame denial, no referrer and a Content-Security-Policy. `/api/*` except health is `no-store`.
- The browser loads Leaflet from `unpkg.com` (pinned with integrity hashes) and map tiles from OpenStreetMap, which sees the
  viewer's address and the map area.

## 8. Integrations (none is part of this branch)

| Integration | State |
|---|---|
| HCM data source | Tooling only; never run against HCM |
| DIGIT sign-in and supervisor mapping | Not implemented; a shared demo PIN stands in |
| DIGIT React supervisor screens | Overview and flag detail exist on branch `t13-dss-anomaly-dashboard` as uncommitted work in a local worktree. They were checked against this backend (as of `c6d5966b`) with a local DIGIT stand-in. Real DIGIT authentication and deployment are unverified. The `static/` dashboard is still needed for rules, feedback, metrics and alerts |
| Superset | **Not integrated.** Planned only |
| ClickHouse | Not used by any code |
| Claude API explanations | Optional, off by default; never run against the real service |
