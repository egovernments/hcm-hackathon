# Quality pass, 23 December 2026

Issue #212, branch `dastak-quality2`.

## Done

- **Tests:** the 13 requested files, offline. They assert current behaviour.
  `server/health.test.ts` covers unset values only. Also new, for the logging
  fixes: `server/log-detail.test.ts`, `server/index.test.ts` and
  `server/visit/route.test.ts`.
- **`PRIVACY.md`:** written from the code.
- **Logging:** the duplicate-check, login-token and failed-write logs now keep
  only step, status and code (`server/log-detail.ts`). The HCM username is no
  longer logged. A timed-out HCM call shows as `code=TIMEOUT`; other failures
  with no HTTP status show `code=none`, so the host and reason are no longer in
  the log.
- **Invalid JSON (follow-up):** such a request now gets a generic 400, and the
  log has only the route, status and `INVALID_JSON`. Before, Express logged a
  piece of the body.
- The two failed-write log lines strip line breaks from the visit id, after a
  CodeQL finding on the PR.
- `web/supervisor` and `server/supervisor` are unchanged.

## Checks

`npm run lint`, `npm run typecheck` and `npm test` pass: 370 tests, 368 passed,
2 skipped. Nothing was run against live HCM, Claude or ElevenLabs.

## Found, not changed

1. `server/duplicate/hints.ts` says `boundaryHints` returns the most recently
   learned code first; it returns it last. All codes are searched, so only the
   comment is wrong. The test asserts the actual order.
2. `probeHcm` in `server/health.ts` still puts the HCM username and error text in
   its `detail`. It is not in the HTTP response; `test:hcm` can read it.
