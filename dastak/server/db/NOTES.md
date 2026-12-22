# server/db

Two different databases, and the difference matters.

**`DATABASE_URL` — read-only Postgres, synthetic data.** Queried for the
duplicate check: "which households were already served near this point?".
Never written to.

**SQLite inside the container — Dastak's own state.** Visits in flight, the
local record of what we wrote to HCM, retry queue. It is lost on every
redeploy, so nothing may live here that we cannot rebuild or re-fetch.

## How to run

Nothing to run yet. Postgres access needs `DATABASE_URL`; absent it, the
duplicate check must degrade to "clear" rather than fail the visit.

## How to test

Intended: the Postgres queries tested against the real sandbox schema (they
are read-only, so this is safe to do live), and the SQLite layer against a
temp-file database.

## Status

Empty. The 30 m query is drafted in `specs/SUMMARY.md`; no code.

## Known issues

- Open question in `specs/SUMMARY.md`: does `DATABASE_URL` reflect records
  written through `HCM_URL` during the event, or is it a static snapshot? If
  static, the duplicate check cannot read from Postgres alone and must consult
  HCM search or local SQLite for same-session doors. This decides the design.
- The SQLite file's path must be outside any mounted read-only layer, and is
  never committed (`.gitignore` covers `*.sqlite`).
