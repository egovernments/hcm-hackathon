# S8 supervisor evidence page: 23 Dec 2026

Branch `dastak-supervisor`, issue #151, PR into `dastak`. There are 16 small commits, each
pushed as it was made. Before every commit, `npm run lint`, `npm run typecheck` and
`npm test` passed. `npm test` now runs 216 tests: 214 pass and the 2 live tests skip.
Of those, 55 are new: 50 in `server/supervisor/` and 5 in `web/supervisor/`.

**Programme rule kept: no photo, video or audio is stored.** A photo leaves only a
SHA-256 hash and, for the doorway, a 64-bit dHash. Names, transcripts and refusal words
are not kept either.

## What was built

| # | Asked | Done |
| --- | --- | --- |
| 1 | Evidence per visit in SQLite at analyse, confirm and skip | A `visit_evidence` table sits in Dastak's own SQLite file, with one row per visit, merged across the calls. It holds GPS and accuracy; start, end and minutes; the doorway dHash and the SHA-256 of each photo; whether a caregiver's voice was heard; the scenario; each child's outcome; pack seen; the SOP check; and breaches. The photo hashes are taken at analyse, because confirm sends no photos. |
| 2 | Flags from `config/supervisor-flags.json` | There are 9 flags. Under 2 minutes is **critical**. The others: GPS accuracy worse than 30 m, no caregiver voice, no pack seen for a child marked delivered, a doorway hash matching another visit's (within 6 bits, over 7 days), two visits within 10 m, a sick child dosed (also critical), and a refusal or skip with no reason. Each flag reads its on/off switch, severity, threshold and plain words from config. |
| 3 | Live view | Shows flagged visits only, critical first, refreshed every 30 s (set in config). Each shows the worker id, time, flags in plain words and "Call worker". The button is a `tel:` link when config holds a phone for that worker. |
| 4 | End of day | Counts visits, new households, children dosed, referrals, skips and flagged visits against `dailyTargets`. The revisit list holds flagged visits, skips and possibly missed buildings, with a Copy button. |
| 5 | Coverage map | Leaflet 1.9.4 (SRI-pinned) on OpenStreetMap tiles. Building footprints come from Overpass, fetched in the background. The fallback is `config/supervisor-buildings.geojson`: 1,139 OSM buildings, fetched today. Every building with no visit within 30 m is outlined as "Possibly missed: people may live here". |
| 6 | `/supervisor` behind `SUPERVISOR_PASSCODE` | When unset, the page and API answer 404. The passcode travels in a header and is compared in constant time. Ten wrong guesses from one address lock it out for 15 minutes. The variable is listed in `.env.example`. |

Changes outside `server/supervisor/` and `web/supervisor/` were kept to the minimum:

- `server/visit/route.ts`: three hook calls and an import.
- `server/index.ts`: mounts the page.
- `.env.example`, `package.json` (typecheck), `scripts/run-tests.mjs` (test suite), and three NOTES lines.

The visit flow, the spoken lines, the brain's prompt and schema, and `contracts/` are
unchanged.

## How it was checked

- **Offline tests** cover:
  - the hashes, on synthetic gradient images;
  - each flag, including the config switch and the thresholds;
  - distances;
  - Overpass, through a stub;
  - the cache and the fallback;
  - the report views;
  - the passcode, including the 404 when disabled, the 401, and the 429 lock-out;
  - confirm and skip through the real visit routes on the fixture HCM client.
- **End to end:**
  - Started the server on a scratch database with the fixture HCM client.
  - Filed 7 synthetic visits and skips through `/api/visit/confirm` and `/api/visit/skip`.
  - Drove headless Chrome through sign-in, Live, End of day and Map.
  - All flags showed as expected. The map drew 1,073 of 1,139 buildings as possibly missed.
- **A first version put 420 buildings on the revisit list.** It is now capped:
  - at most 20 buildings;
  - only those within 60 m of the day's doors;
  - nearest first, with "…and N more: see the map". Both numbers are in config.

- **CodeQL on the PR** raised 3 alerts in the new code. Two were fixed:
  - **"Password hashed insecurely."** SHA-256 had been used only to even out the lengths for a constant-time compare. The compare now runs on the raw bytes.
  - **"File read on a route with no rate limit."** The page is now read once and kept in memory.

  The third alert, "outbound request depends on file data", is left open on purpose. The Overpass URL is read from `config/` and must be https.

## Score

| Criterion | Status |
| --- | --- |
| Code quality | **Met for this work.** Tests sit beside the code (`*.test.ts` in `server/supervisor/`, `view.test.js` in `web/supervisor/`). Lint passes. |
| Builds | **Met if CI passes on the PR.** Lint, typecheck (now including `web/supervisor`) and tests all pass locally. The compiled web JS is committed and matches its source. |
| Security and privacy | **Met.** No credentials or phone numbers are in git. Fixtures are synthetic. Logs carry only a step and a reason, never GPS, names or bodies. No images are stored. The passcode is required, and the page answers 404 when it is unset. |
| Reusability | **Met.** Every rule, threshold, word, target, phone and map value is in `config/`. Modules are small. The wire types are not in `contracts/` (see open questions). |
| Commit quality | **Met.** Each commit uses `<area>: <what> (#151)` and holds one change. One slip: the Overpass timeout change (8 s → 20 s) landed in the commit after the one whose message names it. |
| Hygiene | **Met.** No `dist/`, `node_modules/`, captures or `.env` are committed. The work reaches `dastak` through the PR. |
| Steady progress | **Met.** Each commit was pushed as it was made. |

## Known issues

These are also listed in `server/supervisor/NOTES.md`.

1. **The phone sends `workerId: ''`**, so every visit shows "Worker not recorded" and
   "Call worker" stays disabled. Fixing this needs a change to the visit flow, which was
   out of scope here.
2. **A skip carries no start time or GPS accuracy** (`SkipRecord`). So a plain skip
   cannot get the short-visit or poor-GPS flag.
3. **No speaker labels in today's transcript.** The caregiver's voice is therefore always
   judged from the family's answers. A household with no child under five comes out as
   `unknown` and is never flagged.
4. **"Pack seen" is the brain's `packGiven`**, which is set when the pack is heard *or*
   seen.
5. **The evidence is lost on redeploy**, like the rest of the SQLite file.
6. **The public Overpass server returned HTTP 502** during testing. The page fell back to
   the cached copy and said so.
7. **The map needs internet** on the supervisor's device, for unpkg and the OSM tiles.
8. **The lock-out is counted per address, in memory.** Behind a proxy without
   `trust proxy`, all users share one address and one lock-out.

## Open questions for Tahera

- **Move the supervisor wire types into `contracts/`?** They live in `server/supervisor/`
  for now and are mirrored in `web/supervisor/view.ts`.
- **Send the worker id from the phone (a flow change)?** This would make "Call worker"
  work.
- **Should a skip send `startedAt` and `accuracyM`?** This would be a contract change.
