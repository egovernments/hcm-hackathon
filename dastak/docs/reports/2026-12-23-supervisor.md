# S8 supervisor evidence page: 23 Dec 2026

Branch `dastak-supervisor`, issue #151, PR into `dastak`. Small commits, each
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
| 4 | End of day (removed in the third pass) | Counts visits, new households, children dosed, referrals, skips and flagged visits against `dailyTargets`. The revisit list holds flagged visits, skips and possibly missed buildings, with a Copy button. |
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

## Second pass: plain wording, two new flags, map (later on 23 Dec)

Asked before merge. First merged the latest `dastak` into `dastak-supervisor`
(the HCM check page and the voice fix). `server/index.ts` had one conflict:
both mounts are kept, the supervisor's first, then the HCM check's.
`.env.example` merged by itself and keeps both `SUPERVISOR_PASSCODE` and
`CHECK_PASSWORD`. After the merge `npm test` runs 284 tests: 282 pass and the
2 live tests skip. 63 of them are the supervisor's (8 more than before).

| # | Asked | Done |
| --- | --- | --- |
| 1 | Plain wording and an action for every flag | Each rule in `config/supervisor-flags.json` has `words` (what happened), `why`, `now` and `later`, in the wording given. Live cards show what happened, "Why it matters" and "Do now". The revisit list shows "What happened" and "If not sorted today". Possibly missed buildings and skips that gave a reason take their wording from config too. A child is "child 2 (3-11 months)". The config check refuses a rule with an empty part. |
| 2 | Two new flags from the brain's existing result | `wrong_pack` (critical) and `key_message_missed` (warning). The facts come from `individuals[].age`, `delivery[].packGiven` and `sop[]`, matched against the tenant's own age bands, products and SOP step ids (`server/supervisor/campaign.ts`, read only). Evidence stores the band, the products due and given, and the step ids. It never stores the age, names or wording. Only the three SOP steps named in config count as key messages. The brain's prompt and schema, and `contracts/`, are unchanged. |
| 3 | Map area from HCM (time-boxed to 30 min) | **HCM has no shape.** `boundary-service/boundary/_search` returns `IN_KA_001_001_001_0001` ("Koramangala Community 1") with `geometry: null`, and every parent up to `INA` is the same. Hierarchy `MICROPLAN` does not exist, the hierarchy definition answers 401, and `egov-location` is not routed. So `map.bbox` stays. Took about 10 minutes. Details are in `server/supervisor/NOTES.md`. |
| 4 | Map opens on the day's doors | The map is fitted to the day's doors with 48 px padding, at most zoom 18. With no doors it falls back to `map.center`. |

Two calls made along the way:

- **The age shown is the band, not the months.** The brief's example reads
  "child 2 (10 months)". It also says to store only the band, so the page
  shows "child 2 (3-11 months)".
- **"Days 2 and 3 at home" is an SOP action, not a message.** Its id is
  `normal.handover`, "Hand over the tablets for days 2 and 3". It is counted
  as one of the three key messages all the same.

Other choices:

- `refusal_no_reason` now fires once per visit, not once per child, because
  the new words are about the family.
- `key_message_missed` fires only where a child was dosed: all three messages
  are about the dose.
- A wrong pack counts only when the pack names a product exactly. "spaq"
  alone names neither product, which matches the brain's own wrong-pack
  reminder.
- On the revisit list, possibly missed buildings now come as one group: the
  wording once, then the buildings. The first version repeated the same two
  lines for 20 buildings.

> **Medical wording needs a check against the WHO SMC field guide before
> real use:** `sick_child_dosed` and `wrong_pack`, both "why", "do now" and
> "if not sorted today". The words are as given in the brief, and nobody has
> checked them against the guide yet.

Checked end to end, as before, with 9 synthetic doors filed through the real
routes. These include a 10-month-old given SPAQ 2, and a visit that missed the
days 2 and 3 and vomiting messages plus "do not share", which correctly did
not count. Headless Chrome screenshots were taken of the sign-in page, Live,
End of day and Map. Overpass answered live this time: 1,055 buildings came out
as possibly missed, and 173 of them are near the route.

Out of scope, as asked: the worker id (a visit-flow change), skip timing (a
contracts change), and moving the wire types into `contracts/`.

## Third pass: decisions on PR #156 (later on 23 Dec)

| # | Decision | Done |
| --- | --- | --- |
| 1 | Link Live and Map; colour doors by status | Every filed door has one card, used on Live and in its map popup. Doors are red (critical), orange (flagged) or green (passed), and a skip has a dashed ring. Tapping a door opens its card. A green card says why it passed, from the facts known: minutes, caregiver heard, pack seen for every child dosed, GPS metres; a skip gives its reason. That wording is in config under `passed`. Tapping a Live card, or its "Show on map" button, opens the Map on that door at zoom 19 with its card open. |
| 2 | HCM household id and children on each card | Confirm and skip pass the household id HCM returned to the evidence hooks. The card shows it in a read-only field with a Copy button. Children read "Child 2 (12-59 months): dosed". There are no names; tests check for that. |
| 3 | Remove targets; revisit list on Live; two tabs | `dailyTargets`, the counts and the End of day tab are gone. The revisit list and its Copy button sit under the Live cards. The day picker moved to Map. |
| 4 | Shade only buildings near the day's doors | A building is possibly missed only when no door is within 30 m and one is within `map.revisitWithinM` (60 m). The shading, the headline count and the revisit list all use this one test. In the end-to-end check all three were 191. |
| 5 | Hide Call worker without a phone | There is no button when config has no phone. `server/supervisor/NOTES.md` notes that the number should come from the worker's HCM user once workers log in as themselves. |
| 6 | Save the worker id on skips | `SkipRecord` gains an optional `workerId` (a `contracts/` change, under this decision). The skip route reads it, and both Dastak's own record and the evidence keep it. The phone sends `''`, the same as on a capture, until login arrives. A route test checks that a skip sent with `w-2` keeps `w-2` in both places. |

`npm test`: 284 tests, 282 pass, 2 live tests skip. 63 of them are the
supervisor's: tests were rewritten for the new views, and the targets tests
were removed.

End to end: 10 synthetic doors on the fixture HCM client, driven in headless
Chrome. These screenshots were taken:

- sign-in;
- Live, with the cards and the revisit list;
- the Map overview: 10 doors and 191 buildings shaded;
- a green visit's card: 7 min, voice heard, packs seen, 5 m;
- a Live card that opened its door on the Map.

## Open questions for Tahera

- **Check the medical wording** of `sick_child_dosed` and `wrong_pack` against
  the WHO guide, or name who should.

- **Move the supervisor wire types into `contracts/`?** They live in `server/supervisor/`
  for now and are mirrored in `web/supervisor/view.ts`.
- **Worker login**: once workers log in, the phone should send their id on visits and
  skips, and "Call worker" should take the number from the worker's HCM user.
- **Should a skip send `startedAt` and `accuracyM`?** This would be a contract change.
