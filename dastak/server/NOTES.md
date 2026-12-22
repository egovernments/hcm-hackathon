# server

The one deployable process. Serves the phone web app from `web/` and the API
under `/api`. Node 20 + TypeScript + Express.

## How to run

```bash
cd dastak
npm install
npm run build
npm start                      # listens on 0.0.0.0:${PORT:-8080}
```

Runs with no environment at all — every dependency is optional at boot and
reported as missing rather than fatal.

## How to test

```bash
curl -s localhost:8080/api/health | jq     # 200 even with nothing configured
curl -sI localhost:8080/                   # the web app
npm run typecheck
npm run test:hcm                           # the live checks against HCM_URL
```

## Status

`/` (static), `/api/health` and `POST /api/duplicate/check` work. `hcm/` talks
to the real sandbox and `duplicate/` answers M5 from it. `db/` and `brain/`
are still empty folders with notes — no capture and no Claude call exist yet.

`createApp()` is exported so `test:hcm` can exercise the real routes rather
than a second app assembled to look like them. The listener only opens when
this module is run directly.

## Known issues

- No auth on any endpoint. `POST /api/duplicate/check` now reads from HCM on
  behalf of an unauthenticated caller, so this is no longer hypothetical: it
  must be settled before the service writes to HCM.
- `express.json` is capped at 25 MB to allow base64 frames. A long visit with
  many frames may exceed it; frames likely need to move to multipart or to
  per-frame upload.
- Graceful shutdown closes the listener but does not drain anything else,
  because there is nothing else to drain yet.
