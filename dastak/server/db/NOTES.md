# server/db

Two different databases, and the difference matters.

**`DATABASE_URL` — read-only Postgres, synthetic data (the HCM copy).**
Intended for the duplicate check: "which households were already served near
this point?". Never written to, and nothing in this folder reads it.

**Dastak's own state — the record of every door Dastak filed, holding what
HCM has no field for.** It lives in one of two places:

| `TEAMDB_URL` | Where | Survives a redeploy |
|---|---|---|
| set (deployed) | The team's permanent Postgres 16 (host `teamdb`, reachable only from deployed services), through a `pg` pool of at most 5 | Yes |
| unset (laptop, tests) | SQLite inside the container, `DASTAK_DB_PATH` (default `$TMPDIR/dastak-visits.sqlite`), exactly as before | No |

| File | What it is |
|---|---|
| `backend.ts` | Picks the backend, opens it once, creates every registered table (`create table if not exists`), retries a failed Postgres open after 15 s, `pingTeamDb` for `/api/health`. |
| `visits.ts` | Dastak's own record. `saveVisit`, `getVisit`, `recentVisits`, and `recentDoorsNear` (the duplicate check's second source, #300) — all async. |
| `pgConfig.ts` | TLS settings for any Postgres URL (`sslmode` handling). |
| `fakePg.test-helpers.ts` | An in-process stand-in for a `pg.Pool` over in-memory SQLite, and `useBackend` to run a suite on either backend. |
| `visit_evidence` table | The supervisor's evidence: hashes and facts, no images. Kept by `server/supervisor/store.ts` in the same store. |

Both tables have the same columns on both backends. One type differs: `lat`
and `lng` are `double precision` on Postgres, because Postgres `real` is four
bytes and rounds a longitude by about a metre. The SQL is written once with
`?` placeholders; the Postgres backend numbers them.

## What is in it, and why it has to be

Four things, and HCM configures a field for none of them:

| | Where it comes from | Why HCM cannot hold it |
|---|---|---|
| `refusalReason` | `DeliveryLine.refusalReason` | "Unable to Deliver: refused" has no comment field, and the campaign configured none. |
| `recipientName` | `DeliveryLine.recipientName` | HCM has no concept of an adult who received on someone's behalf. |
| Skip reason | `SkipRecord.reason` / `spokenReason` | The closed-household outcome is enabled with **no reasons**, so "nobody home" and "refused at the threshold" are the same record in HCM. |
| The SOP check | `VisitResult.sop` | HCM's delivery checklist is not configurable. This is Dastak's whole point. |

A fifth, `sop_breaches_json`, lists SOP breaches for the supervisor (today only
"sick child dosed").

The full `VisitResult` is kept alongside them, because the four above are only
meaningful next to the door they came from.

One thing is **not** here on purpose: **no frame is ever
stored.** Images of real doorways and real children go to the brain and
nowhere else — not to disk, not to a log.

## Redeploys

`hack-deploy` replaces the container. **With `TEAMDB_URL` set, nothing here is
lost**: the record and the evidence are on the team Postgres. Without it, they
are in the container's SQLite file and are lost on every redeploy
(`specs/sandbox-deploy.md` §6), while the HCM records survive — so the campaign
would still know a child was refused, and no longer know why.

`TEAMDB_URL` holds a password: it is set in the server's `dastak/.env` only,
never committed. `.env.example` carries it empty.

`/api/health` reports both, status only, never a host or user:

- `teamDb`: `ok` (answers `select 1`), `unreachable`, or `not set`.
- `dastakRecord`: `ok` or `unreachable` — whether the tables could be opened.

## Why `node:sqlite` (the laptop backend)

It ships with Node, so there is no native build and no compiler in the runtime
image. The cost is a floor of Node 22 (the Dockerfile runs `node:24-alpine`,
where it needs no flag) and an experimental-API warning on stderr. The
alternative, `better-sqlite3`, is a bigger change to the deployable than the
feature is.

A store that cannot be opened, or a write that fails, is reported and
swallowed, never thrown: losing Dastak's own record is bad, and refusing to
file a visit to HCM because of it is worse. Postgres failures are logged as an
error code only (`ECONNREFUSED`, `28P01`): pg's messages carry the host and
the user name.

## How to run

Nothing to run. `saveVisit` is called by `POST /api/visit/confirm` and
`POST /api/visit/skip`. On start the server opens the store and creates the
tables, logging `dastak record: team database, tables ready` (or `SQLite in
the container`). If the team database has no TLS, add `?sslmode=disable` to
`TEAMDB_URL`; the log then says `server has no TLS` instead.

## How to test

```bash
npm test             # visits.test.ts and backend.test.ts run on SQLite and on the fake pool
npm run test:hcm     # Phase C ends with a round-trip through the store
curl -s localhost:8080/api/health | jq '.dependencies | {teamDb, dastakRecord}'
```

The live team database is reachable only from deployed services, so it is
never tested from a laptop or CI. The Postgres path is tested through
`fakePgPool`, which takes `$n` placeholders, refuses `?` and `pragma`, and
stores into SQLite. It is not Postgres: a Postgres-only syntax or type error
would get through it. The first deploy with `TEAMDB_URL` is the real test —
check `teamDb: ok` and the start-up log line.

## What the duplicate check still wants from here

One thing: `DuplicateMatch.servedOn` and `DuplicateMatch.delivered`. HCM's
household search returns the household but not what was handed over to it, so
the earphone says "this household was already visited near here" rather than
"two children dosed on Tuesday".

**That is now cheaper than it was.** The M1 pass saw an unscoped project task
search take 30 s and ruled it out of a two-second budget. A task search
*scoped by `clientReferenceId`* was measured at **47 ms** during this pass
(`findVisit`), so the shape of a fix exists — but it needs the match's
reference ids, which the household search does not return either. The two
candidates are unchanged:

1. **A project task search per match**, over `HCM_URL`, keyed on the
   household's own beneficiaries. Correct whatever Postgres contains.
2. **The SQL in `SUMMARY.md` section e**, over `DATABASE_URL`. One round trip
   gives the match and the delivery together, and it is read-only so it is
   safe to try live. Worthless if that database is a static snapshot.

## Known issues

- **Without `TEAMDB_URL`, everything above is lost on redeploy.** Set it on
  the server.
- **Not yet run against the real team database** (unreachable from a laptop).
  Tested on the fake pool only.
- **No copy across.** Visits already in a container's SQLite file stay there
  and are gone at the next redeploy; nothing moves them to Postgres.
- **A failed Postgres open is retried at most every 15 s**, on the next call.
  Visits in that window are filed to HCM with `dastakRecordSaved: false`.
- **Open question 1 in `specs/SUMMARY.md` is still open**: does `DATABASE_URL`
  reflect records written through `HCM_URL` during the event, or is it a static
  snapshot? Still not probed — `DATABASE_URL` is empty in the local `.env` and
  only the sandbox injects it. The probe is one line, and there are now plenty
  of things to look for: `H-2026-12-22-20413692` through `…96` were all written
  through `HCM_URL` today.
- **`/api/health` opens the store on every call**, and with `TEAMDB_URL`
  also runs `select 1` on the pool. The handle and the pool are cached.
- The four traps in `SUMMARY.md` section e still apply to any SQL written
  against `DATABASE_URL`: the resource table is `task_resource`, `address` is
  one physical table shared by three services, household-to-address is
  one-to-one while individual-to-address is many-to-many, and the API's
  `deliveryComment` is the DB's `reasonifnotdelivered`.
