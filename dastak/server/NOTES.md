# server

The one deployable process. Serves the phone web app from `web/` and the API
under `/api`. Node 22+ + TypeScript + Express.

**Node 22 is a floor, not a preference.** Dastak's own record (`db/`) uses
`node:sqlite`, which ships with Node and needs no native build but does not
exist before 22. The Dockerfile runs `node:24-alpine`, where it needs no flag.

## The API

| Route | What it does | Writes? |
|---|---|---|
| `GET /api/health` | HCM, Postgres and Dastak's own record. Always 200. | no |
| `GET /api/evidence/config` | `{url}` from `EVIDENCE_URL`, or `{url: null}`, for the test pages. | no |
| `POST /api/duplicate/check` | "Have we already served this door?" Answers in under 2 s and fails open. | no |
| `POST /api/visit/analyse` | `VisitCapture` → `VisitResult`, through `brain/`. A proposal. | no |
| `POST /api/visit/confirm` | `{capture, result}` → HCM records, then Dastak's own record. | **yes** |
| `POST /api/visit/skip` | `SkipRecord` → a closed household, then Dastak's own record. | **yes** |
| `GET /api/debug/hcm-check`, `GET /api/debug/hcm-raw` | The read-only HCM check page's data. **404 without the `CHECK_PASSWORD` session cookie.** See `debug/NOTES.md`. | no |
| `POST /hcm-check/login`, `/hcm-check/logout` | Password screen for the page above. | no |

**To open the HCM check page:** set `CHECK_PASSWORD`, then go to `/hcm-check/`
(deployed: `https://dastak-spare2.hack.digit.org/hcm-check/`) and enter it.
It is a Dastak-only password, not an HCM login.

`analyse` and `confirm` are two calls on purpose. `analyse` runs when the
worker says "Dastak done" and may run several times as gaps are filled;
`confirm` runs once, when they say "Dastak confirm", and is the only call that
writes anything to HCM.

`confirm` writes **HCM first, Dastak's record second.** If only one of the two
can be written it has to be HCM: that is what the campaign is counted from and
what another team's service can read, while `db/` is Dastak's own (the team database when deployed, a
local SQLite file otherwise). A failed save comes back as `dastakRecordSaved: false` in the
response body and does not stop the visit being filed.

## Logging

Log only step, status and code for an HCM failure: use `errorLogDetail` in
`log-detail.ts`. What is stored and sent is in `../PRIVACY.md`.

## How to run

```bash
cd dastak
npm install
npm run build
npm start                      # listens on 0.0.0.0:${PORT:-8080}
```

Runs with no environment at all — every dependency is optional at boot and
reported as missing rather than fatal. With no HCM credentials it picks the
fixture client, so `/`, `/api/health`, `/api/duplicate/check` and
`/api/visit/skip` all still answer.

## How to test

```bash
npm run lint           # ESLint + typescript-eslint (eslint.config.mjs)
npm run typecheck      # server, config, contracts and the four web modules
npm test               # every module's tests, offline (scripts/run-tests.mjs)
npm run test:brain     # the brain's unit tests only, no API call
npm run test:hcm       # ALL the live checks, against HCM_URL. See below.
npm run eval:brain     # the brain against the live model (needs ANTHROPIC_API_KEY)
curl -s localhost:8080/api/health | jq     # 200 even with nothing configured
```

**`npm run test:hcm` is the one command.** It covers everything that needs the
campaign and everything that does not: auth, health, the tenant inventory, the
duplicate check, the campaign's own configuration, the age-band edge, and then
Phase C — four scripted households and a skip written through `writeVisit` /
`writeSkip` and found again with their per-child statuses. It is safe to run
repeatedly; every `clientReferenceId` comes from one fixed visit id and the
suite finds before it creates.

## Status

**Working end to end against the campaign `Dastak_Dec_2026`.** `test:hcm`:
54 passed, 0 failed. `/api/visit/confirm` and `/api/visit/skip` write real
records; `/api/visit/analyse` is wired to `brain/` and needs
`ANTHROPIC_API_KEY`.

`createApp()` is exported so `test:hcm` can exercise the real routes rather
than a second app assembled to look like them. The listener only opens when
this module is run directly.

## Known issues

- **No auth on the visit endpoints.** (The `/api/debug` routes are behind `CHECK_PASSWORD`.) `POST /api/visit/confirm` now writes to a live
  campaign on behalf of an unauthenticated caller. This was a worry when the
  service only read; it is a real hole now.
- **`express.json` is capped at 25 MB** to allow base64 frames. A long visit
  with many frames may exceed it; frames likely need multipart or per-frame
  upload.
- **`/api/visit/analyse` has no latency budget of its own.** The brain's own
  eval measured 8.2 s average, 11.7 s worst case — see
  `docs/reports/2026-12-22-s4-brain.md`. The route does not time it out,
  because a partial answer is worth nothing at a door.
- Graceful shutdown closes the listener but does not drain in-flight visit
  writes. A SIGTERM mid-`confirm` loses the response, not the records: the
  HCM writes are already idempotent, so the phone can simply send again.
