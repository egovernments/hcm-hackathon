# 2026-12-23: live log check matches the current log format (#288)

## What changed

The live check "a failed HCM write tells the phone nothing about HCM" (`server/hcm/smoke.ts`)
expected the old log wording. It now expects what `server/log-detail.ts` writes:
- `step=create household status=400 code=VALIDATION_ERROR` for an HCM rejection
- `step=create household status=none code=TIMEOUT` for a timeout

It still checks, and now more strictly:
- The phone gets only `visitId`, `error` and the spoken line, with no HCM detail.
- The log holds no HCM error text. A planted `secret-body-text` / `secret-host` must not appear.
- The log holds no username: neither a fake one planted in the HCM error nor the real
  `HCM_USERNAME` if set.
- The log holds nothing from the request body (the made-up name `Testhead`, the transcript
  `test door`).

No server code changed.

## Checks

`npm run test:hcm`: 73 passed, 0 failed. Lint, typecheck and `npm test` pass.
