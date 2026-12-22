# server/hcm

The only place that talks to the sandbox HCM APIs at `HCM_URL`. Everything
else uses the types in `contracts/` and never builds an HCM payload itself.

Planned surface:

- `auth.ts` — mint and refresh a user token for `TENANT` from `HCM_USERNAME` /
  `HCM_PASSWORD`, and build the `RequestInfo` envelope every HCM POST needs.
- `household.ts`, `individual.ts`, `member.ts` — create calls.
- `beneficiary.ts`, `task.ts` — project beneficiary and the delivery record.
- `referral.ts` — the health referral scenario.
- `config.ts` — read project, product variants and MDMS masters so `config/`
  can overlay the real values over the placeholders.

See `specs/SUMMARY.md` for the endpoints, request shapes, required fields and
the citations behind them.

## How to run

Nothing to run yet. It will need `HCM_URL`, `HCM_USERNAME`, `HCM_PASSWORD`
and `TENANT` in the environment.

## How to test

Intended: fixtures in `fixtures/` replayed against a fake HTTP server, so the
mapping is tested without the sandbox being up. A thin live smoke test against
`HCM_URL` for the auth call only.

## Status

Empty. Specification done, no code.

## Known issues

- The token lifetime and refresh behaviour of the sandbox are not established
  yet; see the open questions in `specs/SUMMARY.md`.
- Writes must be idempotent on retry. The plan is to derive every
  `clientReferenceId` deterministically from `visitId`, so a retried visit
  cannot create a second household. Not implemented.
