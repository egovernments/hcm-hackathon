# server/duplicate

"Have we already served this door?" Answers a `DuplicateCheckRequest` with a
`DuplicateCheckResponse` and a line for the earphone, before the worker starts
talking.

The rule: a household already served within `duplicateRadiusM` (30 m for `kb`)
is a `possible_match`, never an automatic reject. The worker decides by saying
**"Dastak revisit"** or **"Dastak new house"** — the check informs them, it
does not block them.

## What it says, exactly

> *"This household was already visited near here. Say Dastak revisit or Dastak
> new house."*

One constant, `DUPLICATE_SPOKEN`, and `test:hcm` asserts it word for word.
Two deliberate choices in that sentence:

- **It names both commands in full.** Every Dastak command starts with
  "Dastak" (`contracts/index.ts`, `Command`) precisely so that ordinary speech
  is never mistaken for one — which means "same house or new?" was not an
  answerable question, because "new" on its own is not a command.
- **It claims nothing about doses.** Household `_search` returns the
  household, never what was handed over to it, so any count here would be
  invented. The test asserts the line contains no digit at all. Saying "one
  child dosed" at a door where three were is worse than saying nothing,
  because the worker would believe it.

| File | What it is |
|---|---|
| `index.ts` | `checkDuplicate`, the radius widening, the budget. |
| `hints.ts` | The boundary cache that makes it fast. Read this one first. |
| `route.ts` | `POST /api/duplicate/check`. |

## Metres in, kilometres out

HCM's `HouseholdSearch.searchRadius` is in **kilometres** — the distance
formula uses 6371.4, the Earth's radius in km, and the field's own javadoc
says so. Dastak thinks in metres everywhere else, because a doorway is 30 m
from the last one and not 0.03 of anything.

**So 30 m goes on the wire as `0.03`.** A factor-of-1000 error here would make
every door in the district a possible match. The conversion lives in exactly
one function, `metresToSearchRadiusKm` in `server/hcm/live.ts`, and
`test:hcm` asserts it.

## Why it is fast, and what that costs

Measured against tenant `kb` on 2026-12-22:

| household `_search` | time |
|---|---|
| `searchRadius` alone | 5.5 s |
| `searchRadius` + `boundaryCode` | 0.05 s |

A hundredfold, and the reason is in the schema: there is **no index on
`address(latitude, longitude)`**, so a bare radius search computes an `acos`
over every household in the tenant. `address.localitycode` *is* indexed, so
adding a boundary turns the same query into an index scan.

Nobody at a door can speak a boundary code and `DuplicateCheckRequest` does
not carry one, so the check learns them. Every result names the boundary of
each household it found; those codes are remembered against a ~1 km grid cell,
and the next door in the same community takes the fast path.

What that costs:

- **The first door in a new community is answered on the slow path**, which
  usually means the budget expires and the worker hears "couldn't check for
  repeats, go ahead". The search is deliberately left running afterwards,
  because it is the only thing that can teach us the boundary.
- **A household filed under a different boundary code 30 m away is invisible
  to the fast path.** A cell keeps up to four codes and searches all of them
  in parallel, which covers the ordinary case of a cell straddling two
  communities, but not a mis-filed boundary.

Both go away entirely if `DuplicateCheckRequest` gains a `boundaryCode` — the
phone knows its project's boundary. That change is recommended in the report
and deliberately **not** made here, because `contracts/` was out of scope for
this pass.

## How to run

```bash
npm run build && npm start
curl -s -X POST localhost:8080/api/duplicate/check \
  -H 'content-type: application/json' \
  -d '{"lat":12.9716,"lng":77.5946,"accuracyM":5}' | jq
```

With no HCM credentials this answers from the fixture, which has one household
at `-13.234567, 34.567891`.

## How to test

`npm run test:hcm` covers it end to end through the real route against the
real sandbox: the conversion, the test household found at its own point and
not found 100 m away, both answers inside the budget, the accuracy widening,
and the fail-open path.

## Status

**Working.** Measured through the route against the sandbox on 22 Dec:
1825 ms for the first door in a new area, 164 ms for a `possible_match`,
56 ms for a `clear`.

## Known issues

- **`DuplicateMatch.servedOn` and `delivered` are empty.** Household `_search`
  does not carry the delivery, and the spoken line says what we know rather
  than inventing a date — which is why it names no dose count. Filling them
  needs a project task search for the matched household: a second round trip,
  not wired yet. It is now cheaper than the M1 pass thought — a task search
  scoped by `clientReferenceId` measured **47 ms** during this pass, against
  the 30 s an unscoped one took — but it still needs reference ids the
  household search does not return. See `server/db/NOTES.md`.
- **Phone GPS accuracy at a doorway is often worse than 30 m.** The radius is
  widened by the reported accuracy and capped at double, which keeps a bad fix
  from matching the whole street, but a genuinely bad fix still produces more
  possible matches than it should. `doorwayFrame` is in the contract to help
  disambiguate; how it is used is not designed yet.
- **The boundary hint cache is in-process and lost on redeploy.** That is
  deliberate — it is a cache, not state — but it means the first door after
  every deploy is on the slow path.
- **It must fail open, and does.** Unreachable HCM, a slow search or a
  malformed body all return `clear` with a spoken caveat and HTTP 200. A 400
  would be invisible to a worker whose phone is on their chest.
