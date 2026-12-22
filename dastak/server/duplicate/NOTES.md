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

It lives in `config/sops/smc.json` as `lines.duplicate.match`, with the clear
and couldn't-check answers beside it; `test:hcm` asserts each word for word.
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

So the answer always comes from **scoped** searches, run in parallel:

- the tenant's own boundary, `boundaryCode` in `config/tenants/kb.json`, where
  every household Dastak writes is filed (`hcm/write.ts` stamps it, because the
  brain sends none);
- plus any other boundaries learned for this ~1 km grid cell.

A cell with nothing learned also starts an **unscoped** search in the
background. It is never awaited; when it lands it teaches the cell which other
boundaries have households there. Only one runs at a time: one scan leaves a
scoped search under 200 ms, two push it to 3-7 s, past the budget.

"Clear" is only said when every scoped search answered. If one failed and
nothing was found, the worker hears "couldn't check".

What that costs:

- **A household filed under another boundary is invisible to the first check in
  its cell.** It reads "clear"; later checks find it.
- **A household filed under no boundary is never found.** That includes any
  filed through the app before this fix.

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

`npm run test:hcm`. The offline checks (boundary always searched, a late
unscoped result still learned, a failed search not read as clear, writes
stamped with the tenant boundary) run with no credentials. The live ones write
a household with no boundary and expect `possible_match` at its point on the
first check, and `clear` 100 m south, both under 2 s.

## Status

**Passing against the sandbox** on 22 Dec: `possible_match` in 55 ms at a
household written with no boundary, `clear` 100 m south in 48 ms. Not yet
tested on the deployed app.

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
  deliberate: it is a cache, not state. Only other teams' boundaries depend
  on it.
- **It must fail open, and does.** Unreachable HCM, a slow search or a
  malformed body all return `clear` with a spoken caveat and HTTP 200. A 400
  would be invisible to a worker whose phone is on their chest.
