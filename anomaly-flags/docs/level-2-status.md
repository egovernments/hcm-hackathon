# Level 2 status

As of 2026-12-23, branch `niramaya-final-release`. Code as of commit `f22203a1` (on top of `3e9ace52` and `c6d5966b`); this
documentation is the commit after it.

**The definition of "Level 2" is not in this repository.** The requirement rows in section 2 are the team's working list.
Open question: what are the organisers' official Level 2 criteria?

## Status labels

| Label | Meaning here |
|---|---|
| **Verified** | Implemented, with automated tests that have a recorded passing run |
| **Not fully verified** | Implemented, but not run in the real environment, or no confirmed run of its current tests |
| **Partial** | Some parts exist; the capability cannot be used end to end |
| **Planned / deferred** | Designed or intended only |
| **Blocked** | Waits on something outside the team's code |

"Verified" refers to **synthetic data on SQLite, one process**, and rests on the results under [test evidence](#test-evidence).
Nothing here has run on real HCM data.

## 1. Components

| Capability | Status | Note |
|---|---|---|
| Seven deterministic rules | Verified | thresholds unchanged |
| Flag workflow, audit, dismissal reasons | Verified | status and audit row are written together |
| Rule editing without code | Verified | the rule change, the flags it creates or supersedes and the configuration log are one transaction |
| Demo sign-in, sessions, rate limit | Verified | demo authentication only |
| Team isolation (synthetic SQLite) | **Verified** | the cross-team duplicate-flag leak is fixed in `3e9ace52` and covered by tests; no database row-level security |
| Metrics and accuracy against planted anomalies | Verified | |
| Template-based investigation (not AI) | Verified | |
| Alert outbox with simulated channels | Verified | alerts are queued with the flag and sent by a background delivery thread; unsent ones are retried |
| Malformed field records | Verified | a record with a missing or impossible value is left out and reported; it does not stop detection |
| Restart keeps data; guarded demo reset | Verified (one process, SQLite) | known gaps under [known limitations](#known-limitations) |
| Atomic writes: flag + audit + alerts, status + audit, rule edit + configuration log, seed and reset | Verified | failed writes roll back and leave no open transaction (a two-process test covers the lock) |
| Time and data labels: `Asia/Kolkata`, `[start, end)`, per-row timestamp checks, `data_class` and `timezone` in the API | Verified (synthetic) | see [architecture](architecture.md#time-and-data-model) |
| Browser dashboard | Verified on the machine that ran the suite | the engine suite had 0 skipped tests, so the browser tests ran there; not re-run elsewhere |
| Real e-mail and webhook delivery | Not fully verified | no delivery to a real recipient recorded |
| Docker image and compose file | Not fully verified | no recorded build or run |
| HCM sandbox deployment | Not fully verified | see the open questions |
| PostgreSQL roles, migrations V001-V004, loader, backup and restore | Not fully verified | exercised on disposable or local instances; see [data-platform/README.md](../data-platform/README.md) |
| Extraction from HCM | Not fully verified | code exists; never run against the HCM source; no real data imported |
| Engine on PostgreSQL (T05) | Planned / deferred | schemas and roles exist, but no application tables, driver or port |
| Real HCM import and use by the engine (T06 to T08) | Planned / deferred | no import and no source-to-engine adapter. `RATE` and `ODD_HOURS` are feasible, `DUPLICATE_BENEFICIARY` and `LOAD_MISMATCH` conditional, `GEOFENCE`, `DOWN_SYNC` and `COVERAGE_GAP` unsupported |
| Rule behaviour fixes and multi-day evaluation (T09, decision D7) | Planned / deferred | not started; see known limitations |
| Claude API explanations (T11) | Not fully verified | off by default, on request, synthetic data only, same validator as the templates; tested with a fake client, never run against the real service |
| Re-sent records | Verified (synthetic) | a record identical in everything but id and arrival time is released once; a corrected record still counts as a second one |
| React dashboard (`web/`) | Verified on the machine that ran it | component tests and a scripted Chrome walk-through; phone size only, no real phone |
| Real DIGIT sign-in and supervisor mapping (T12) | Planned / deferred | not verified against a real DIGIT environment |
| DIGIT React screens: overview and flag detail (T13) | Not fully verified | branch `t13-dss-anomaly-dashboard`: uncommitted work in a local worktree, not part of this branch; 51 scripted checks against a local DIGIT stand-in, run against the backend as it was at `c6d5966b` |
| DIGIT React screens: rules, feedback, metrics, alerts inbox | Planned / deferred | use the `static/` dashboard |
| Statistical or machine-learning detection | Planned / deferred | none exists |
| ClickHouse (T17) | Planned / deferred | not used by any code |
| Superset (T18, T19) | Planned / deferred (also blocked externally) | **not integrated**; see section 4 |

## 2. Working requirements

| Requirement | Status | How it is shown |
|---|---|---|
| Replay a day and detect anomalies | Verified (synthetic) | Replay tab |
| Alert outside the dashboard | Partial | messages are composed and routed; sms and whatsapp are simulated, e-mail real only if SMTP is set |
| Investigate a flag with evidence | Verified (templates) | flag drawer |
| Review, validate, act, close | Verified | flag drawer, audit trail |
| Dismiss with a reason, then change a rule | Verified | Feedback and Rules tabs |
| Event-to-flag, flag-to-closure, dismissal rate | Verified, in replay time | Metrics tab |
| Campaign-level reporting beyond the app | Planned / deferred | Superset; also blocked externally |

The DIGIT React work covers only the overview and flag detail. The rows above that name the Feedback, Rules or Metrics tabs,
and the alerts inbox, depend on the `static/` dashboard.

## Test evidence

Run on 2026-12-23 on a Windows machine, Python 3.12, from the `anomaly-flags` folder of this branch (code at `f22203a1`; the
later commits change documentation only).

| What | Command | Result |
|---|---|---|
| Engine, API, security, privacy, atomicity, browser (branch `niramaya-level2`) | the same tests in four parallel parts | **600 passed, 0 failed** |
| React dashboard (branch `niramaya-level2`) | `npx vitest run` in `web` | **97 passed** |
| The same engine suite on `niramaya-final-release` | `python -m pytest tests -q -p no:cacheprovider` | **525 passed, 0 failed, 0 skipped**, 1 warning |
| Data platform without databases | `python -m pytest tests -q -p no:cacheprovider` in `data-platform` | **689 passed, 137 skipped**, 0 failed |
| Scripted demo flow (seed, replay, flag detail and investigation, rule change, dismissal, workflow to closure, metrics and feedback, cross-team 404, reset refused) | throwaway SQLite file in a temp folder, driven through the HTTP API | **14 of 14 checks passed**; the script is not part of the repository |
| T13 React dashboard checks (reported earlier, not re-run) | 51 scripted checks | all passed against backend `c6d5966b` and a local DIGIT stand-in |

The one warning is a `StarletteDeprecationWarning` about `httpx` (the installed fastapi and starlette are newer than
`requirements.txt`); it does not affect results.

The 137 data-platform skips are tests that need something this run did not have: disposable PostgreSQL instances
(`NIRAMAYA_TEST_PG_URL` and friends), a source instance, TLS certificate files, a restore-role container, or POSIX permission
bits. They were **not** run, so the PostgreSQL behaviour of the loader, migrations and backup is not re-verified by this run.
Real DIGIT authentication and production deployment are unverified.

## Known limitations

### Detection (read in the code; not each confirmed by a test)

- A dismissed, closed or superseded flag is never raised again for the same key. `ODD_HOURS` and `LOAD_MISMATCH` keys have no
  date, so with several days of data a worker could get only one of each.
- `COVERAGE_GAP`: a worker offline at a checkpoint is never checked for that checkpoint later.
- `RATE` counts any 60 seconds and `GEOFENCE` any 60 minutes from the first far delivery (`tests/test_rule_edges.py`). The HCM campaign
  totals made by `campaign_snapshot.py` still count clock minutes, so they can miss a burst that crosses one.
- `LOAD_MISMATCH` is evaluated only for workers who recorded a return, and not for a worker who delivered without any stock issued.
- `DUPLICATE_BENEFICIARY` compares IDs exactly: the same ID typed with other capitals or spaces is not matched.
- `COVERAGE_GAP` skips a worker with no assigned households.
- The campaign is one day with fixed shift hours (`SIM_DATE`, `SHIFT_START`, `SHIFT_END`); events outside the replay window are
  still processed, because `[start, end)` is defined but not yet enforced. Evidence times are `HH:MM` without a date.

Further rule-behaviour changes are deferred to T09 (decision D7) and need separate approval.

### Data safety (synthetic SQLite)

Fixed and tested since `c6d5966b`: a crash can no longer leave a flag without its audit row and alerts; a failed write no
longer leaves an open transaction or holds the SQLite write lock; a rule edit and its configuration-log row are one transaction;
the emptiness check looks at every table in the database, not a fixed list.

Still open:

- **The reset deletes real rows** added to a database that is marked synthetic. The marker records who seeded the database,
  not what it holds now. Provenance is re-checked inside the reset transaction, but SQLite takes its write lock only at the
  first write, so another process could change the database in between (not tested).
- **HCM campaign totals are unreviewed.** They cover three of the seven rules. Whether a repeated person and dose is a real double
  treatment, a second registration or a sync effect is not known, and a jump between two rounds of one campaign is unexplained.
- **The reset clears only the tables the app defines.** A table it does not know about keeps its rows. Such a table also makes
  a database count as "has records", so start-up keeps it and never seeds over it.
- Concurrent start-ups of several processes can still fail (one wins and the others stop with a database error). Nothing
  enforces a single process, and uvicorn reads `WEB_CONCURRENCY`, which would start several.
- Alert delivery runs in its own background thread (E1), so a slow mail server or webhook no longer delays detection or the API.
  Delivery is at least once: a gateway that accepts a message and then times out can receive it again. A blocked send holds
  one delivery slot (`NOTIFY_WORKERS`, default 4) until the gateway's own timeout. Single process only.
- Whether an empty database with only unrecognised, empty tables should be seeded has not been decided.

Do not put real data in the engine's database. Moving the engine to PostgreSQL (T05) is the planned way to close the first
two items, with grants that remove the engine's delete rights.

### Time and data labels (T04 defaults)

- The campaign timezone is `Asia/Kolkata`. If the machine has no time-zone database, the same zone is used as a fixed
  UTC+05:30 offset and a warning is logged; no other zone is guessed.
- The hourly chart in the flag detail (`hourly`) still adds a fixed 5.5 hours in SQL; it is correct for IST only.
- Which HCM field is the device event time and which is the server arrival time (decision D2) is **provisional** and must be
  checked against real HCM data. Extraction windows are UTC days on the server `createdtime`; an IST campaign day needs a
  window in the campaign timezone before any real import.

### Operations and security

- One shared PIN for all accounts.
- Sessions, rate limits and the investigation queue are in memory. Run one process only.
- No database row-level security, no TLS in the app, container runs as root, API schema is publicly readable.
- No backup tool for the SQLite database.
- No penetration test, dependency audit or load test.

## 3. Deferred and next steps

Suggested order; each needs team approval.

1. Rehearse the demo on the machine that will show it.
2. Application tables and a PostgreSQL port of the engine (T05), then the real-data adapter (T07) and, once approved, a first
   real import (T06, T08).
3. Rule fixes and multi-day evaluation (T09, decision D7).
4. One supervised run of the Claude explanations against the real service (T11); real DIGIT sign-in (T12).
5. Commit the React work after review; verify it against a real DIGIT environment (T13).
6. ClickHouse and Superset (T17 to T19), if the external blockers clear.

## 4. External dependencies

| Item | Needed |
|---|---|
| Superset | permission to create a database connection, and a network route to a database it can reach. As recorded on 2026-12-23 the account could not create one and our database listened on loopback only |
| Real HCM data | approval to import; agreed meaning of success statuses and dose index; stock units; confirmation of decision D2 |
| Geofence, sync and coverage on real data | worker assigned areas, sync or heartbeat records, per-worker targets; a privacy decision on coordinates |
| External LLM | approval to send derived evidence outside; model and key |

## 5. Open questions

1. What are the official Level 2 criteria?
2. What does the HCM sandbox persist, and can it set environment variables and terminate TLS?
3. [data-platform/README.md](../data-platform/README.md) says the extraction pipeline was never run against any PostgreSQL,
   while the data-platform tests run it against disposable instances when they are configured. Which run results are current?
4. Has V004 been applied to the persistent local database? The latest record (2026-12-23) says no; not re-checked.
