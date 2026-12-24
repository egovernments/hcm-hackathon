# Niramaya - field activity and anomaly flags (HCM hackathon, use case 05)

Watches frontline activity, raises **signals to check** (never findings against a worker), alerts the *person responsible*
and follows every flag to a recorded closure.

> **What this demo is.** It replays a **synthetic, HCM-shaped campaign day** (12 workers, 2 teams, 11 planted anomalies and
> 1 decoy). It is *not* live HCM data and uses no real records. Detection is **fixed rules**, and investigations are
> **templates** by default. A supervisor can ask for an AI explanation only if the server has it switched on (off by default). SMS and WhatsApp alerts are
> **simulated** unless a gateway is configured; e-mail is real only when SMTP is set.
> Superset is **not** integrated.

## Documentation

| Document | Contents |
|---|---|
| [docs/anomaly-flags-story.pdf](docs/anomaly-flags-story.pdf) | the slides: problem, approach, solution, impact (simulated day) |
| [docs/anomaly-flags-demo.mp4](docs/anomaly-flags-demo.mp4) | the demo video, 4 min 25 s (simulated day) |
| [docs/architecture.md](docs/architecture.md) | components, data flow, rules, database, what is planned |
| [docs/setup-and-operations.md](docs/setup-and-operations.md) | install, configure, run, Docker, data and reset, tests, troubleshooting |
| [docs/deploy.md](docs/deploy.md) | the hackathon sandbox, and merging into `niramaya` |
| [docs/api-reference.md](docs/api-reference.md) | every route, its access rule and its errors |
| [docs/level-2-status.md](docs/level-2-status.md) | what is verified, partial, planned or blocked; known limitations |
| [data-platform/README.md](data-platform/README.md) | PostgreSQL snapshot tooling (not used by the running app) |

## Quick start

```bash
pip install -r requirements.txt
uvicorn app.main:app --port 8080      # open http://localhost:8080
```

Users: `S-1` and `S-2` (supervisors, one team each) and `M-1` (campaign manager). PIN: `DEMO_PIN`, or `niramaya` if unset.
Before a demo set `NIRAMAYA_ALLOW_DEMO_RESET=1` to enable *Reset day*. Details, including Windows commands, are in
[setup and operations](docs/setup-and-operations.md).

**A restart keeps all data.** The demo day is loaded only into an empty database. *Reset day* deletes all records and reloads it.

## Demo script (about 5 minutes)

At 150x the simulated day (05:00 to 21:00) lasts a little over 6 minutes. Start from a fresh or reset day, with the React
dashboard built (`cd web`, `npm ci`, `npm run build`).

1. **Sign in as `M-1`.** *Campaigns* opens. The **Simulated** tag marks the replayed day. Open the running campaign, then a team, then
   a worker: deliveries, coverage and flags at each level.
2. **Open a flag for work outside the assigned area.** The screen shows what to check first, the assigned area, the flagged deliveries
   and the worker's trips outside the area on a map with *Play the day*, the possible explanations, and the worker's other flags.
3. **Sign in as `S-1` or `S-2`.** *Alerts sent* shows only the messages for that supervisor, each with a link to its flag. If
   e-mail is set up, the flags for unaccounted stock also arrive in the inbox.
4. **Work a flag to closure:** review, confirm it is real, act, close. The last three need a note, and each step is recorded.
5. **False alarm:** as `S-2`, dismiss the `W-09` flag (a legitimate border community). A reason is mandatory. As `M-1`,
   *What we learned* then shows the dismissal rate and a tuning suggestion.
6. **Change a rule without code:** as `M-1`, in *Rules*, change a threshold, the severity, how people are told, or **who acts on new
   flags** (the team's supervisor or the campaign manager). The change is versioned and logged. Flags already raised stay with the
   same person.
7. **Results:** event-to-flag, flag-to-closure, dismissal rate, planted anomalies caught, coverage gaps.

Rehearse it on the demo machine. If `web/` is not built, the app serves the older `static/` page, which has other tab names and
no campaign pages or choice of who acts.

## Status at a glance

| Piece | Status |
|---|---|
| Rules, workflow, audit, metrics, template investigations (synthetic data, SQLite) | implemented and tested: engine and web tests, results ([evidence](docs/level-2-status.md#test-evidence)) |
| Team isolation | **verified on synthetic SQLite** (the cross-team duplicate-flag leak is fixed and tested) |
| Atomic writes (flag + audit + alerts, status + audit, rule edit + config log) | verified on synthetic SQLite, one process |
| Restart safety and guarded demo reset | tested for one process; [known risks](docs/level-2-status.md#known-limitations) remain |
| Date, time zone and data labels | `Asia/Kolkata`; `[start, end)` convention; bad timestamps quarantined per row; `data_class` and `timezone` in the API |
| Sign-in | **demo only**: one shared PIN |
| SMS / WhatsApp / e-mail | simulated by default; real delivery not verified |
| PostgreSQL platform and extraction tooling | built; never run against HCM; engine does not use it |
| DIGIT React screens (overview and flag detail) | branch `t13-dss-anomaly-dashboard`: uncommitted work in a local worktree, **not part of this branch**; checked against a local DIGIT stand-in only |
| AI explanations (Claude) | optional, off by default, synthetic data only unless HCM totals are allowed separately; run by hand against the real service on synthetic data, automated tests use a fake client |
| HCM data, real DIGIT sign-in | not implemented |
| Superset | not integrated |

The full list with evidence is in [docs/level-2-status.md](docs/level-2-status.md).

## Guardrails

- Flags are worded "signal to check". No endpoint changes a worker's status, pay or record.
- Another team's flag answers 404, and only the person responsible (by default the team's supervisor) moves a flag. **Team isolation is verified on synthetic
  SQLite:** a `DUPLICATE_BENEFICIARY` flag that matches another team's delivery tells its supervisor only that a match may exist,
  not whose it is, which household, when or where (fixed in `3e9ace52`, with tests). Row-level security in a database is not
  implemented.
- The manager can view all teams, comment, edit rules and control the replay. The manager moves a flag only if its rule names the
  manager as the person who acts.
- Workers are identified by code only. Opening a flag's detail is written to `access_log`.
- Secrets come from environment variables only.

## Not ready for real use

Shared PIN, plain HTTP, in-memory sessions, single process, no database row security, publicly readable API schema, no
security audit or load test. Two known data-safety gaps remain: the synthetic marker is database-wide, so the
reset would delete real rows that someone added to a database marked synthetic, and starting several processes on one database
is not guarded. See [known limitations](docs/level-2-status.md#known-limitations).

## Using real HCM data

Nothing here has run on real data. The project's recorded aggregate inspection found the rules are not equally feasible:

| Rule | On a first real snapshot |
|---|---|
| `RATE`, `ODD_HOURS` | feasible from task device times; the campaign time zone is `Asia/Kolkata` by default, and which HCM field is the device time is still to be verified |
| `DUPLICATE_BENEFICIARY` | only after status and dose meanings are confirmed |
| `LOAD_MISMATCH` | needs stock-unit mapping and per-day, per-product balancing |
| `GEOFENCE`, `DOWN_SYNC`, `COVERAGE_GAP` | **unsupported**: no assigned areas, sync records or per-worker targets |

## Layout

```
app/             engine, API, workflow, alerts, investigations (SQLite)
web/             React dashboard (TypeScript, Vite, Leaflet)
static/          older dashboard, served when web/ is not built
tests/           engine, API, security, start-up safety, investigation and browser tests
data-platform/   PostgreSQL roles, loader, extraction, backup and restore
docs/            documentation
```

License: MIT ([LICENSE](LICENSE)).
