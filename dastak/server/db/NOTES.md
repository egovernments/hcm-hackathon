# server/db

Two different databases, and the difference matters.

**`DATABASE_URL` — read-only Postgres, synthetic data.** Intended for the
duplicate check: "which households were already served near this point?".
Never written to.

**SQLite inside the container — Dastak's own state.** Visits in flight, the
local record of what we wrote to HCM, retry queue. It is lost on every
redeploy, so nothing may live here that we cannot rebuild or re-fetch.

## Status

**Still empty, and for this pass that is the right answer.**

Neither database was used in the M1/M5 pass, and neither was for want of time:

- **Postgres was explicitly out of scope.** The brief for this pass ruled out
  `DATABASE_URL` entirely — HCM is reached over HTTP at `HCM_URL` and nothing
  else. The 30 m SQL in `specs/SUMMARY.md` section e is still unexecuted and
  still unverified against the real schema.
- **SQLite was explicitly out of scope** for this pass too.

The duplicate check does not need either of them today. It reads through
HCM's own household `_search`, which is correct whatever `DATABASE_URL` turns
out to be — see `server/duplicate/NOTES.md`.

## What the duplicate check still wants from here

One thing, and it is the reason this folder will not stay empty:
`DuplicateMatch.servedOn` and `DuplicateMatch.delivered`. HCM's household
search returns the household but not what was handed over to it, so the
earphone currently says "a household of 4 is already registered right here"
instead of "three nets here on Tuesday".

Two ways to fill that, and the choice is not yet made:

1. **A project task search per match**, over `HCM_URL`. Correct whatever the
   Postgres snapshot contains, but a second round trip inside a two-second
   budget — and the project task search was observed taking 30 s and returning
   500s during this pass, so it cannot sit on the critical path as it stands.
2. **The SQL in `SUMMARY.md` section e**, over `DATABASE_URL`. One round trip
   gives the match and the delivery together, and it is read-only so it is
   safe to try live. It is worthless if that database is a static snapshot.

## Known issues

- **Open question 1 in `specs/SUMMARY.md` is still open**: does `DATABASE_URL`
  reflect records written through `HCM_URL` during the event, or is it a
  static snapshot? Nothing in this pass touched it, so nothing in this pass
  answered it. The probe is one line — write a household through `HCM_URL`,
  then look for it in Postgres — and
  `dastak-s1-smoke-0001-hh` / `H-2026-12-22-20413628` is already there to look
  for.
- **The SQLite file's path must be outside any mounted read-only layer**, and
  is never committed (`.gitignore` covers `*.sqlite`).
- The four traps in `SUMMARY.md` section e still apply to any SQL written
  here: the resource table is `task_resource`, `address` is one physical table
  shared by three services, household-to-address is one-to-one while
  individual-to-address is many-to-many, and the API's `deliveryComment` is
  the DB's `reasonifnotdelivered`.
