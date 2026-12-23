# server/supervisor

The supervisor evidence page's server side: per-visit evidence, flags, the
live and end-of-day views, and the coverage map. The page is
`web/supervisor/`.

**Programme rule: no photo, video or audio is stored.** A photo leaves
behind a SHA-256 and, for the doorway, a 64-bit dHash. Neither can be turned
back into an image. No names, no transcript and no refusal words are kept
here either: a child is a position in the household list, and a refusal or a
skip keeps only "a reason was given: yes or no".

| File | What it does |
|---|---|
| `config.ts` | Loads and checks `config/supervisor-flags.json`: rules, thresholds, words, daily targets, worker phones, map area. |
| `evidence.ts` | Builds the evidence for one visit: GPS and accuracy, start, end and minutes, dHash and SHA-256, caregiver's voice, scenario, child outcomes, pack seen, SOP check, breaches. |
| `store.ts` | `visit_evidence` table in Dastak's SQLite file, one row per visit, merged across analyse, confirm and skip. |
| `record.ts` | The three hooks `server/visit/route.ts` calls. They never fail or slow a visit. |
| `flags.ts` | The nine flags, each driven by config. |
| `geo.ts` | Distances in metres; point-to-building distance. |
| `buildings.ts` | Building footprints from Overpass, with `config/supervisor-buildings.geojson` as the fallback. |
| `report.ts` | The live list, counts against targets, the revisit list, missed buildings and the map data. |
| `route.ts` | `/supervisor` and `/api/supervisor/*`, behind `SUPERVISOR_PASSCODE`. |

## When evidence is taken

| Call | What it adds |
|---|---|
| `POST /api/visit/analyse` | The only call carrying photos, so the hashes are taken here, after the answer has gone. Start, end, GPS, accuracy, caregiver's voice and the proposed result. Stage `analysed`. |
| `POST /api/visit/confirm` | The facts as filed. The phone sends no photos on confirm, so the hashes from analyse are kept. Stage `confirmed`. |
| `POST /api/visit/skip` | GPS, doorway hashes, skip reason and whether one was spoken. Stage `skipped`. |

Only `confirmed` and `skipped` visits are flagged or compared. A visit that
was analysed and then cancelled is counted as "analysed but never filed".

## The flags

All in `config/supervisor-flags.json` under `rules`. Each has `enabled`,
`severity` (`critical` or `warning`), `words` with `{placeholders}`, and its
threshold.

| Code | Fires when | Default |
|---|---|---|
| `short_visit` | A visit (not a skip) took less than `minMinutes` | 2 min, **critical** |
| `poor_gps` | Accuracy worse than `maxAccuracyM` | 30 m |
| `no_caregiver_voice` | Nobody but the worker was heard (see below) | |
| `no_pack_seen` | A child marked delivered with no `packGiven` | |
| `doorway_reused` | Doorway dHash within `maxHammingDistance` bits of another visit's, in `lookbackDays` | 6 bits, 7 days |
| `visits_too_close` | Another filed door on the same day within `minDistanceM` | 10 m |
| `sick_child_dosed` | The brain's existing `sick child dosed` breach | **critical** |
| `refusal_no_reason` | A child refused with no reason recorded | |
| `skip_no_reason` | A skip with no spoken reason | |

Revisits (`householdId` set) are not compared for the doorway or distance
flags: they are the same door by design.

### Caregiver's voice

With speaker labels in the transcript (`Speaker 1:`, `speaker_0:`, `[S2]:`),
two or more voices means heard. Without them, it comes from the family's
answers in the brain's existing result: an eligibility answer or a refusal
reason can only have come from the caregiver. A household with no child under
five has neither, so it is `unknown` and never flagged. The brain's prompt and
schema are unchanged.

## How to run

```bash
# .env (never committed)
SUPERVISOR_PASSCODE=<a long random value>

npm run build && npm start   # then open http://localhost:8080/supervisor
```

Unset passcode: `/supervisor` and `/api/supervisor/*` answer 404. The
passcode is sent in the `x-supervisor-passcode` header, compared in constant
time, and ten wrong guesses from one address lock it out for 15 minutes.

To put a phone number behind "Call worker", add it on the server only:
`"workers": { "<workerId>": { "phone": "+91…" } }`. Never commit one.

## How to test

```bash
npm test      # includes server/supervisor/*.test.ts and web/supervisor/*.test.js
```

Every test is offline: Overpass is replaced by a stub, and SQLite is a temp
file.

## Status

Done: evidence at analyse, confirm and skip; nine flags; live, end of day and
map views; passcode. Tried end to end on 23 Dec 2026 with the fixture HCM
client and synthetic visits in headless Chrome.

## Known issues

- **The phone sends `workerId: ''`** (`web/visit/flow.ts`), so every visit
  shows "Worker not recorded" and "Call worker" has no number to look up.
  Fixing it is a change to the visit flow, which was out of scope.
- **A skip carries no start time and no GPS accuracy** (`SkipRecord` has no
  fields for them). A skip after an analyse takes them from it; a plain skip
  has neither, so it never gets the short-visit or poor-GPS flag.
- **The transcript has no speaker labels today**, so the caregiver's voice
  always comes from the answers. The speaker path is ready for when it does.
- **"Pack seen" is `packGiven`**, which the brain sets when the pack is
  *heard or seen*, not only seen.
- **Lost on redeploy**, like everything else in the SQLite file
  (`server/db/NOTES.md`).
- **The public Overpass server is unreliable**: it returned HTTP 502 during
  testing. The page then shows the cached copy and says so. The cached file
  was fetched on 23 Dec 2026.
- **The map needs internet on the supervisor's device**: Leaflet comes from
  unpkg (SRI-pinned) and tiles from tile.openstreetmap.org. Fine for a demo;
  heavy use needs a tile provider of its own.
- **Lock-out is per address, in memory.** Behind a proxy without
  `trust proxy`, every user shares one address and one lock-out.
- The wire types live in `server/supervisor/` and are mirrored in
  `web/supervisor/view.ts`, because `contracts/` changes need Tahera's
  say-so. Moving them there is a one-step follow-up.
