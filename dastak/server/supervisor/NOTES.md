# server/supervisor

The supervisor evidence page's server side: per-visit evidence, flags, the
live and end-of-day views, and the coverage map. The page is
`web/supervisor/`.

**Programme rule: no photo, video or audio is stored.** A photo leaves
behind a SHA-256 and, for the doorway, a 64-bit dHash. Neither can be turned
back into an image. No names, no transcript and no refusal words are kept
here either: a child is a position in the household list with its age band
(not its age), a refusal or a skip keeps only "a reason was given: yes or
no", and the SOP check keeps step ids, not the wording.

| File | What it does |
|---|---|
| `config.ts` | Loads and checks `config/supervisor-flags.json`: rules, thresholds, the four plain parts of each flag, the "why it passed" lines, worker phones, map area. |
| `campaign.ts` | Reads age bands, products and SOP step ids from the tenant config the brain uses. Read only: the brain is not changed. |
| `evidence.ts` | Builds the evidence for one visit: GPS and accuracy, start, end and minutes, dHash and SHA-256, caregiver's voice, scenario, child outcomes with age band and products due and given, pack seen, SOP step ids, breaches. |
| `store.ts` | `visit_evidence` table in Dastak's own record (team Postgres with `TEAMDB_URL`, else SQLite), one row per visit, merged across analyse, confirm and skip. |
| `record.ts` | The three hooks `server/visit/route.ts` calls. They never fail or slow a visit. |
| `flags.ts` | The eleven flags, each driven by config. |
| `geo.ts` | Distances in metres; point-to-building distance. |
| `buildings.ts` | Building footprints from Overpass, with `config/supervisor-buildings.geojson` as the fallback. |
| `report.ts` | One card per door (status, flags or why it passed, HCM household id, children by number and age band), the Live view with the revisit list, and the Map view. |
| `days.ts` | The days of the campaign cycle, from `campaign.cycle` in the tenant config. |
| `rules.ts` | The Rules panel's list: name, trigger with thresholds, severity and source, from config. |
| `route.ts` | `/supervisor` and `/api/supervisor/*`, behind `SUPERVISOR_PASSCODE`. |

## When evidence is taken

| Call | What it adds |
|---|---|
| `POST /api/visit/analyse` | The only call carrying photos, so the hashes are taken here, after the answer has gone. Start, end, GPS, accuracy, caregiver's voice and the proposed result. Stage `analysed`. |
| `POST /api/visit/confirm` | The facts as filed, and the household id HCM gave. The phone sends no photos on confirm, so the hashes from analyse are kept. Stage `confirmed`. |
| `POST /api/visit/skip` | Worker id, GPS, doorway hashes, skip reason and whether one was spoken, and the id of the closed household HCM filed. Stage `skipped`. |

Only `confirmed` and `skipped` visits are flagged, compared or shown. A visit
that was analysed and then cancelled is not a door.

## Cards, colours and possibly missed buildings

Every filed door has one card, the same on Live and in its map popup:
critical (red), flagged (orange) or passed (green). A green card says why it
passed from the facts known: minutes, caregiver heard (or could not be told),
pack seen for every child dosed (or none dosed), GPS metres; a skip gives its
reason. These lines are under `passed` in the config.

A building is **possibly missed** only when no door is within
`map.missedRadiusM` (30 m) **and** one is within `map.revisitWithinM` (60 m)
that day: a street the worker walked. Others are drawn plain. The map's
headline count, the shading and the revisit list all use the same test, so
they agree.

## Days and grouped dots

`/api/supervisor/live` and `/day` take `?date=YYYY-MM-DD`; with none they
answer for today in `timezone`. `/live` also lists the cycle's days, built
from `campaign.cycle.startDate` and `endDate` in `config/tenants/kb.json`:
change those for the next cycle.

Doors within `map.groupWithinM` (6 m) share one dot on the map.

## The flags

Each rule also has `name`, `trigger` (with `{placeholders}` for its
thresholds) and `source`, shown in the Live tab's Rules panel. A rule with no
`source` reads "Source not confirmed". The WHO citations are as the team gave
them; the wording has not been checked against the guide.

All in `config/supervisor-flags.json` under `rules`. Each has `enabled`,
`severity` (`critical` or `warning`), its threshold, and four plain parts
written for a reader who never saw the system, with `{placeholders}`:

| Part | Says | Shown on |
|---|---|---|
| `words` | What happened | Live card, revisit list |
| `why` | Why it matters | Live card |
| `now` | What to do during the day | Live card |
| `later` | What to do if it is not sorted today | Revisit list |

A child is "child 1 of 2 (3-11 months)": its number among the visit's
children (not its place in the household, so an only child is "1 of 1") and
its age band. Never a name.

| Code | Fires when | Default |
|---|---|---|
| `sick_child_dosed` | The brain's existing `sick child dosed` breach, once per sick child dosed | **critical** |
| `short_visit` | A visit (not a skip) took less than `minMinutes` | 2 min, **critical** |
| `wrong_pack` | A dosed child's pack names a product, and it is not the one for the child's age band | **critical** |
| `no_pack_seen` | A child marked delivered with no `packGiven`, and none of the rule's `evidenceSteps` (dose watched, tablets handed over) covered or partial: the brain had neither the worker's words nor a clear photo of the pack | |
| `key_message_missed` | A child was dosed and the brain's SOP check has one of the `messages` step ids as `missed` | |
| `no_caregiver_voice` | Nobody but the worker was heard (see below) | |
| `doorway_reused` | Doorway dHash within `maxHammingDistance` bits of another visit's, in `lookbackDays` | 6 bits, 7 days |
| `visits_too_close` | Another filed door on the same day within `minDistanceM` | 10 m |
| `poor_gps` | Accuracy worse than `maxAccuracyM` | 30 m |
| `refusal_no_reason` | A child refused with no reason recorded (once per visit) | |
| `skip_no_reason` | A skip with no spoken reason | |

`possiblyMissed` holds the same parts (no `now`) for a building with no door
near it, and `skipped` the words for a skip that gave its reason: neither is
a flag, but both go on the revisit list.

### Wrong pack and key messages

Both come from the brain's existing result; its prompt, schema and
`contracts/` are unchanged.

- **Wrong pack**: the age (`individuals[i].age`, years) is rounded to whole
  months and matched to `campaign.ageBands`, the same way the brain's own
  wrong-pack reminder does. The pack given (`DeliveryLine.packGiven`) counts
  only when it is exactly a product name: "spaq" alone names neither, so it
  is never a wrong pack. Evidence keeps the band id and its months, the
  product due and the product given; never the age.
- **Key messages**: only the three step ids under
  `rules.key_message_missed.messages` count: `normal.handover` (days 2 and 3
  at home), `normal.msg_vomiting` and `normal.msg_fever`. `partial` is not
  missed. No other missed SOP item is a flag. The brain's `sop[].item` is
  matched to its step id through the SOP file, and only the id is stored.
  Rows written before this change kept the wording instead, so they never
  raise this flag.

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
`"workers": { "<workerId>": { "phone": "+91…" } }`. Never commit one. A
worker with no phone has no button at all.

**Once workers log in as themselves, the number should come from the
worker's HCM user** (the user's mobile number on HCM's user service), not
from this file, which then only needs to be an override.

## How to test

```bash
npm test      # includes server/supervisor/*.test.ts and web/supervisor/*.test.js
```

Every test is offline: Overpass is replaced by a stub, SQLite is a temp
file, and the Postgres path runs on an in-process fake pool (`store.test.ts`
runs against both).

## Status

Done: evidence at analyse, confirm and skip; eleven flags, each with what
happened, why, do now and if not sorted today; Live (flagged cards and the
revisit list) and Map (every door by colour, linked both ways); passcode.
The daily targets and the end of day view were removed on PR #156. Tried end to end on 23 Dec 2026 with the fixture HCM client
and synthetic visits in headless Chrome.

## Map area: HCM has no boundary shape

Checked on 23 Dec 2026 against the sandbox, read only:
`POST /boundary-service/boundary/_search?tenantId=kb&codes=…` returns the
campaign boundary `IN_KA_001_001_001_0001` ("Koramangala Community 1") with
**`geometry: null`**, and so does every boundary above it
(`boundary-relationships/_search`, hierarchy `ADMIN`: INA > IN_KA >
IN_KA_001 > IN_KA_001_001 > IN_KA_001_001_001 > IN_KA_001_001_001_0001).
Hierarchy `MICROPLAN` does not exist, `boundary-hierarchy-definition/_search`
answers 401 to this user, and `egov-location` is not routed (404). So the
Overpass query and the missed-building count still use `map.bbox`. If HCM
gains a shape, it can replace the box for both.

## Known issues

- **The phone sends `workerId: ''`** (`web/visit/flow.ts`), on visits and
  now on skips too, so every card shows "Worker not recorded" and no "Call
  worker" button. The server keeps whatever id is sent, for both; filling it
  in is the coming login work. Until then `unnamedWorker` in
  `config/supervisor-flags.json` puts a made-up name on those cards; remove it
  once real ids arrive.
- **A skip carries no start time and no GPS accuracy** (`SkipRecord` has no
  fields for them). A skip after an analyse takes them from it; a plain skip
  has neither, so it never gets the short-visit or poor-GPS flag.
- **The transcript has no speaker labels today**, so the caregiver's voice
  always comes from the answers. The speaker path is ready for when it does.
- **"Pack seen" is `packGiven`**, which the brain sets when the pack is
  *heard or seen*, not only seen.
- **The medical wording** of `sick_child_dosed` and `wrong_pack` (why, do
  now, later) has not been checked against the WHO SMC field guide yet.
- **The age shown is the band**, "3-11 months", not the child's months,
  because evidence keeps only the band.
- **Lost on redeploy only without `TEAMDB_URL`**: on SQLite, like
  everything else in the file (`server/db/NOTES.md`). Deployed with it, the
  evidence is on the team Postgres and survives.
- **The public Overpass server is unreliable**: it returned HTTP 502 during
  testing. The page then shows the cached copy and says so. The cached file
  was fetched on 23 Dec 2026.
- **The map needs internet on the supervisor's device**: Leaflet comes from
  unpkg (SRI-pinned) and tiles from tile.openstreetmap.org (`map.tiles`).
  Fine for a demo; heavy use needs a tile provider of its own.
- **OSM tiles need a referrer.** With the page's old
  `<meta name="referrer" content="no-referrer">`, the deployed map got 403
  "Access blocked: App is not following the tile usage policy" on every tile.
  The tile layer, the meta tag and a `Referrer-Policy` header on
  `/supervisor` now all say `strict-origin-when-cross-origin` (only the
  origin goes to OSM, never the path), and the config check refuses
  `no-referrer`. CARTO's `light_all` was tried on 23 Dec 2026 and now serves
  an "API KEY REQUIRED" image for every tile, whatever the referrer.
- **Lock-out is per address, in memory.** Behind a proxy without
  `trust proxy`, every user shares one address and one lock-out.
- The wire types live in `server/supervisor/` and are mirrored in
  `web/supervisor/view.ts`, because `contracts/` changes need Tahera's
  say-so. Moving them there is a one-step follow-up.
