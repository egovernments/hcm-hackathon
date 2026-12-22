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
```

## Status

Scaffold. `/` (static) and `/api/health` work. `hcm/`, `db/`, `brain/` and
`duplicate/` are empty folders with notes — no capture, no Claude call, no HCM
write exists yet.

## Known issues

- No auth on any endpoint. Fine while there is nothing to protect; must be
  settled before the service writes to HCM.
- `express.json` is capped at 25 MB to allow base64 frames. A long visit with
  many frames may exceed it; frames likely need to move to multipart or to
  per-frame upload.
- Graceful shutdown closes the listener but does not drain anything else,
  because there is nothing else to drain yet.
