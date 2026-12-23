# server/db

Two different databases, and the difference matters.

**`DATABASE_URL` — read-only Postgres, synthetic data.** Intended for the
duplicate check: "which households were already served near this point?".
Never written to.

**SQLite inside the container — Dastak's own state.** `visits.ts`. The record
of every door Dastak filed, holding what HCM has no field for.

| File | What it is |
|---|---|
| `visits.ts` | Dastak's own record. `saveVisit`, `getVisit`, `recentVisits`. |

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

`verification` is set when the brain runs two engines: `verified` when the
thorough check agreed before filing, `unverified` when it failed or timed out
and the visit was filed on the fast answer alone. A supervisor should look at
unverified visits first. Null with one engine.

The full `VisitResult` is kept alongside them, because the four above are only
meaningful next to the door they came from.

One thing is **not** here on purpose: **no frame is ever
stored.** Images of real doorways and real children go to the brain and
nowhere else — not to disk, not to a log.

## It is lost on redeploy

`hack-deploy` replaces the container, and the container is where the file
lives — `specs/sandbox-deploy.md` §6: "Data a service stores in its container
(for example SQLite) is lost when the service is deployed again."
`DATABASE_URL` is read-only, so there is nowhere else to put it today.

**So after a redeploy the campaign still knows a child was refused, and no
longer knows why.** The HCM records survive; the reasons do not. That is the
sharp edge of this folder and it is why the trade-off is written at the top of
`visits.ts` as well as here.

`DASTAK_DB_PATH` points the store at a volume the day there is one. That is
the entire fix — one environment variable — and
`specs/sandbox-deploy.md` already carries the open question to the organisers:
*can a service have storage that survives a redeploy?*

`/api/health` reports the store as a dependency alongside HCM and Postgres,
as `ok` or `unreachable` only.

## Why `node:sqlite`

It ships with Node, so there is no native build and no compiler in the runtime
image. The cost is a floor of Node 22 (the Dockerfile runs `node:24-alpine`,
where it needs no flag) and an experimental-API warning on stderr. The
alternative, `better-sqlite3`, is a bigger change to the deployable than the
feature is.

A store that cannot be opened is reported and swallowed, never thrown: losing
Dastak's own record is bad, and refusing to file a visit to HCM because a
local file would not open is worse.

## How to run

Nothing to run. `saveVisit` is called by `POST /api/visit/confirm` and
`POST /api/visit/skip`.

## How to test

```bash
npm run test:hcm     # Phase C ends with a round-trip through the store
curl -s localhost:8080/api/health | jq .dependencies.dastakRecord
```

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

- **Everything above is lost on redeploy.** Said twice because it is the one
  thing somebody will be surprised by.
- **Open question 1 in `specs/SUMMARY.md` is still open**: does `DATABASE_URL`
  reflect records written through `HCM_URL` during the event, or is it a static
  snapshot? Still not probed — `DATABASE_URL` is empty in the local `.env` and
  only the sandbox injects it. The probe is one line, and there are now plenty
  of things to look for: `H-2026-12-22-20413692` through `…96` were all written
  through `HCM_URL` today.
- **`/api/health` now opens the store on every call.** It is a local file and
  the handle is cached after the first open.
- The four traps in `SUMMARY.md` section e still apply to any SQL written
  against `DATABASE_URL`: the resource table is `task_resource`, `address` is
  one physical table shared by three services, household-to-address is
  one-to-one while individual-to-address is many-to-many, and the API's
  `deliveryComment` is the DB's `reasonifnotdelivered`.
