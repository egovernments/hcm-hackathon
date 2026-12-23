# Niramaya - field activity and anomaly flags (HCM hackathon, use case 05)

An intelligence layer for HCM that watches frontline activity, raises **signals to check** (never findings
against a worker), alerts the *responsible supervisor outside the dashboard*, and follows every flag to a
recorded closure.

> **Data honesty.** This demo replays a **synthetic, HCM-shaped campaign day** (12 workers, 2 teams, ~2,700
> events, 11 planted anomalies + 1 decoy). It is *not* live HCM data and uses no real records. The replay
> clock is compressed (default 150x), so flag-to-closure is reported in simulated minutes *and* wall seconds.
> Alert channels SMS/WhatsApp are **simulated** unless a gateway is configured (see Alerts).

## Architecture and integration status

```
 DIGIT HCM (Java services, Kafka, PostgreSQL)      <- existing platform, NOT modified by this project
        |  read-only, allow-listed columns, scoped, pseudonymised   (data-platform/: dry-run query builder + loader; extractor pending)
        v
 local PostgreSQL 15  [src = imported snapshot | app = engine data | meta = migration ledger]    (data-platform/, roles + backup/restore)
        |  src -> engine events adapter                                                          (NOT implemented)
        v
 Python anomaly engine (FastAPI, this folder)  --- signals, workflow, audit, deterministic investigations --->  supervisors
        ^
 DIGIT React UI (health-dss module)  <- intended final UI                                                (NOT implemented; the static page here is a prototype)
```
The engine is deliberately a **separate Python service**, not merged into the Java backend. What is and is not done:

| Piece | Status |
|---|---|
| Seven rules, workflow, audit, alerts, metrics, deterministic investigations (synthetic replay, SQLite) | implemented and tested |
| Sign-in (demo PIN), sessions, rate limiting, team-scoped authorisation | implemented and tested; **demo authentication only** |
| Data platform: roles/schemas, allow-listed loader with pseudonymisation, manifests, backup and restore | implemented; see `data-platform/README.md` for what ran against a real PostgreSQL |
| Extraction from the HCM source database | **not implemented** (only a dry-run query printer exists); no real HCM data has been read or imported |
| Source-to-engine adapter and PostgreSQL port of the engine | **not implemented** |
| DIGIT token authentication, supervisor mapping from DIGIT | **not implemented** |
| React integration in `health-dss` | **not implemented** |
| Production deployment, real-data validation, performance at scale | **not done / not verified** |

## Run it

```bash
pip install -r requirements.txt
uvicorn app.main:app --port 8080      # open http://localhost:8080
python -m pytest -q                   # engine, API, security and hardening tests (+ browser tests if Playwright and Chrome exist)
```
Demo PIN is `niramaya` (override with `DEMO_PIN`; the server logs a warning at start-up while the built-in PIN is in use). Users: `S-1`, `S-2` (supervisors, each sees only their team)
and `M-1` (campaign manager: all teams, edits rules, controls the replay).

Deploy on the HCM sandbox: `hack-deploy niramaya --port 8080` from this folder (Dockerfile included).

### Data, restarts and the demo reset
The application database (flags, audit, dismissals, investigations, rule history, alert outbox, access log) is **application
history and is never rebuilt on start**. A restart keeps every record; an *empty* database is seeded with the synthetic day once.
- **Local:** `DB_PATH` defaults to `data/niramaya.db` (git-ignored). To start from a fresh day, stop the server and delete that file,
  or use the reset below.
- **Docker:** the image keeps the database at `/data/niramaya.db` on a volume. Use the compose file, which mounts the named volume
  `niramaya_engine_data`: `DEMO_PIN=... docker compose -f docker-compose.yml up -d --build`. Restarting or recreating the container
  keeps the data. **Never run `docker compose down -v` or `docker volume rm` for it: that deletes the history.** Any other
  deployment must mount a persistent directory at the folder of `DB_PATH` (on the organiser sandbox, confirm what `hack-deploy` persists).
- **Demo reset (destructive, synthetic data only):** the manager's *Reset day* button / `POST /api/replay {"action":"reset"}` wipes
  every record and reloads the synthetic day. It is **off by default** and works only when `NIRAMAYA_ALLOW_DEMO_RESET` is exactly
  `1` (anything else, including `true` or a typo, means off) **and** the database carries the synthetic marker written by the seeder.
  Otherwise the request answers 403 and nothing changes. It never runs at start-up, whatever the setting.
- A database that already holds records but has no synthetic marker (for example one made by an earlier version) is kept as it is and
  cannot be reset from the app.
- **Fail closed on provenance:** a database whose `data_class` is anything other than exactly `synthetic` (for example `real`), or
  that carries any unexpected metadata, is never seeded, never overwritten and never reset, even if it holds no records; the service
  refuses to start on it (`ProvenanceError`) and changes nothing.
- The reset is **all or nothing**: the wipe and the reload are one transaction, so if the reload fails the previous database is left
  exactly as it was. The first seed of an empty database is all or nothing too.

## Demo script (about 5 minutes)

1. **Sign in as M-1**, set speed 150x. Activity streams onto the map and team table (deliveries, per hour,
   route km, coverage of assigned households, last sync).
2. **An anomaly fires.** Open a flag: rule + thresholds, the exact data behind it, the worker's recent
   activity, route and assigned area on the map, other flags on the same worker.
3. **Alert outside the dashboard.** *Alerts inbox* shows the WhatsApp/SMS/email message that went only to the
   responsible supervisor, with a deep link back to the flag.
4. **Sign in as S-1 / S-2** and move a flag Open -> Review -> Validated -> Action -> Closed. Every step needs
   its note and is audited (who, when, from -> to).
5. **False alarm.** The W-09 geofence flag is a legitimate border community. Dismiss it: a reason is
   mandatory. *Feedback* now shows the rule's dismissal rate and a tuning suggestion.
6. **Change config, no code.** As M-1 open *Rules*, set GEOFENCE `radius_factor` to `1.5`, Save. Flags that no
   longer match are marked *superseded* (not counted as dismissals); real out-of-area flags remain.
7. **Metrics** tab: median event->flag, median flag->closure, dismissal rate, planted anomalies caught
   (computed by the system), coverage gaps flagged during vs after the shift.

Controls (manager): speed selector, *Reset day* (reseeds everything; shown only when `NIRAMAYA_ALLOW_DEMO_RESET=1`, see
"Data, restarts and the demo reset"). Because a restart now keeps the data, the demo is reset with that button, not by restarting.

## What is implemented

| Baseline deliverable | Where |
|---|---|
| Ingestion of HCM-shaped data: delivery, GPS, sync, beneficiary, load issued (synthetic replay) | `app/seed.py`, `app/replay.py` - offline-first: events carry phone time and server arrival time |
| Activity tracking per user and team | `/api/state`, *Live* tab |
| Anomaly checks (all 6 in the brief + implausible rate) | `app/engine.py` |
| Rule config without code (anomaly, severity, channels, who acts) | `rules` table, *Rules* tab, `PUT /api/rules/{id}` (validated, versioned, logged) |
| Supervisor dashboard + map, context on every flag | *Live* tab and flag drawer |
| Alerts beyond in-app, routed only to the responsible supervisor | `app/alerts.py` |
| Workflow to closure, audit on every flag, dismissal needs a reason | `app/workflow.py`, `audit` table |
| Feedback: dismissals stored per rule and visible | `dismissals` table, *Feedback* tab |
| Metrics computed by the system + accuracy vs planted | `app/metrics.py`, *Metrics* tab |
| Guardrails | see below |

### Checks

| Rule | Data type | Fires when | Tunable (config) |
|---|---|---|---|
| ODD_HOURS | delivery | deliveries outside the working window | `day_start`, `day_end` |
| RATE | delivery | too many deliveries in one minute | `max_per_minute` |
| GEOFENCE | location | deliveries beyond the assigned area radius | `radius_factor`, `min_events` |
| LOAD_MISMATCH | stock | issued != delivered + returned beyond tolerance | `tolerance_pct` |
| DUPLICATE_BENEFICIARY | beneficiary | same beneficiary delivered twice in a cycle | `include_same_worker` |
| DOWN_SYNC | sync | worker on shift without a sync for too long | `max_gap_minutes` |
| COVERAGE_GAP | coverage | visited share of assigned households below checkpoint | `checkpoints`, `grace_minutes` |

COVERAGE_GAP is suppressed for a worker whose device is offline at the checkpoint (data would be incomplete),
so a sync problem is not reported as a coverage problem.

### Guardrails
- Flags are worded "signal to check"; the UI footer and every alert say so. No endpoint changes a worker's
  status, pay or record - there is nothing to penalise automatically.
- A supervisor sees only the teams they supervise; another team's flag answers 404. Only the responsible
  supervisor can act; the manager can view and edit rules.
- Workers are identified by code only (no names). Viewing a flag (which includes location) is written to
  `access_log`.
- Secrets (SMTP, webhook, PIN) come from environment variables only.

### Security model (what is enforced, and what is not)
Enforced in code and covered by tests (`tests/test_security.py`, `tests/test_auth.py`, `tests/test_hardening.py`):
- **Authentication:** every `/api/*` endpoint except `login`, `login-options` and `health` needs a session token (`X-Token`); tokens
  expire (default 8 h), are revoked on logout or when the same browser signs in as someone else, and are random 192-bit values.
  Failed sign-ins are rate-limited per client address + user and per user; the limiter's memory is bounded **without ever forgetting
  an active lockout**; unknown users get the same responses as wrong PINs.
- **Authorisation:** a supervisor reaches only the teams they supervise (anything else answers 404, so ids cannot be probed); only
  the responsible supervisor can act on or regenerate a flag's investigation; only the manager can edit rules or control the replay.
  Flag transitions are compare-and-set, so two racing requests cannot both succeed.
- **Input handling:** SQL is parameterised (the few dynamic fragments are lists of `?` placeholders or constant table names); notes
  are length-limited; rule parameters are type-, range- and shape-checked; replay controls reject out-of-range numbers.
- **Browser:** all server text is HTML-escaped; strict response headers (`nosniff`, frame denial, no referrer, a Content-Security-Policy
  without inline script) and `Cache-Control: no-store` on API responses; the two Leaflet files are pinned with subresource integrity.
- **Alerts:** e-mail uses STARTTLS with certificate verification; the webhook must be `http(s)`; failure details never echo server messages.

**Not enforced / known limitations:** sign-in is one shared demo PIN for all accounts (a placeholder for DIGIT authentication);
sessions and the login limiter live in one process's memory; there is **no database-level row security** (team scoping exists only in
the Python layer); the app serves plain HTTP and needs TLS terminated in front of it; the engine's own database is still SQLite and
synthetic (the PostgreSQL port is a later task), and after a restart the replay clock resumes at the last released event and the
in-memory investigation queue is empty, so a flag that was still waiting for its investigation needs a manual regenerate; the Docker image runs as root; the CSP permits inline style attributes; the map
loads tiles from OpenStreetMap, which sees the viewer's address and map area. A formal penetration test or dependency audit has **not**
been performed.

### Alerts
`in_app` always. `email` is really sent if `SMTP_HOST` (+ `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`) is set. Any
channel is also POSTed as JSON to `ALERT_WEBHOOK_URL` if set - point it at a Slack/Telegram/WhatsApp-gateway
bridge. Otherwise sms/whatsapp are stored in the outbox with status `simulated`.

An alert is queued as `pending` together with its flag. One left `pending` or `failed` is retried no sooner than
`NOTIFY_RETRY_SECONDS` (default 60) while the flag is OPEN or IN_REVIEW and the replay is running. Delivery is at-least-once:
a gateway that accepts a message and then times out can receive it again.

## Measuring honestly
- *Event -> flag* starts at the phone-clock time of the event (or, for absence rules like DOWN_SYNC, the moment
  the threshold is crossed) and ends when the server first flags it. Offline-first sync delay is therefore
  included.
- *Flag -> closure* covers closed and dismissed flags; shown in simulated minutes and wall seconds.
- *Accuracy* compares flags with the planted-anomaly table (`planted`): recall, precision, decoy firings.
- Do not use the manager's "jump" API for measurement runs; run at a steady speed.

## Taking it to real HCM data (design and current findings; nothing here has been run on real data)
The checks are functions over an `events` table, so a source adapter has to fill `events`. The inspection of the hackathon database
(aggregates only) found that, with the data available, the seven rules are **not** equally feasible, and no thresholds were changed to
make them look so:

| Rule | On the first real snapshot |
|---|---|
| RATE, ODD_HOURS | feasible from task device times; ODD_HOURS needs a campaign time-zone decision (the engine assumes IST) |
| DUPLICATE_BENEFICIARY | feasible only after the status and dose semantics are confirmed (two success-like statuses exist; the engine counts one) |
| LOAD_MISMATCH | needs a stock-unit mapping and per-day/product partitioning that the engine does not have yet |
| GEOFENCE, DOWN_SYNC, COVERAGE_GAP | **unsupported**: no worker assigned areas, no sync or location heartbeat rows, coverage targets only per project |

The engine also assumes one synthetic day (`SIM_DATE`, shift window) and a PostgreSQL port is still to be done. The hackathon's
anonymised GPS may be shifted, so it can validate counts and rates but not true geofences.

## Tests: what has actually been run
- `python -m pytest -q` in this folder: engine, workflow, API, authentication, team-scoping, investigation, hardening and
  real-browser tests (the browser tests need Playwright and Chrome and skip themselves otherwise). All run without Docker or a database.
- `python -m pytest tests -q` in `data-platform/`: static and unit tests run anywhere; the tests that need a disposable PostgreSQL
  (loader, privileges, backup/restore, role rehearsal) **skip unless a test instance is configured** and were last executed against one
  on 2026-12-22, before the latest loader changes. Re-run them before the first real import.

## Layout
```
app/            engine.py workflow.py auth.py alerts.py evidence.py investigator.py investigation_service.py
                replay.py seed.py metrics.py config.py db.py main.py       (SQLite engine + API)
static/         index.html app.js investigation.js style.css               (prototype UI; Leaflet map)
tests/          engine, API, security, hardening, investigation and browser tests
data-platform/  local PostgreSQL platform: roles/schemas, allow-list, loader, backup/restore (own README)
```
License: MIT.
