# server/hcm

The only place that talks to the sandbox HCM APIs at `HCM_URL`. Everything
else uses `client.ts` and the types in `contracts/`, and never builds an HCM
payload itself.

| File | What it is |
|---|---|
| `client.ts` | The `HcmClient` interface and its input/output types. The whole surface the rest of Dastak sees. |
| `live.ts` | The real client against `HCM_URL`. Paths, payload mapping, `writeVisit`. |
| `fixture.ts` | Fixed data, no network. Lets `brain/`, `duplicate/` and the phone app be built without the sandbox. |
| `http.ts` | The POST helpers. Also the only place HCM's error messages are made safe to log. |
| `auth` (inside `live.ts`) | Token minting and caching, and the `RequestInfo` envelope. |
| `refs.ts` | `clientReferenceId` derivation. Every record starts `dastak-`. |
| `geo.ts` | Distance in metres, shared by `live.ts` and `fixture.ts`. |
| `env.ts` | Reads `dastak/.env` without a dependency. Existing environment always wins. |
| `index.ts` | Picks `live` or `fixture` and exports the module's public surface. |
| `smoke.ts` | `npm run test:hcm`. The live checks, and the evidence behind the report. |

`live` is chosen only when `HCM_URL`, `HCM_USERNAME` and `HCM_PASSWORD` are
all set; otherwise the fixture, so the service still runs on a laptop with no
credentials. `DASTAK_HCM_CLIENT=fixture` forces the fixture.

## How to run

Needs `HCM_URL`, `HCM_USERNAME`, `HCM_PASSWORD` and `TENANT` — from the
environment in the sandbox, from `dastak/.env` locally. Nothing else reads
them and nothing ever logs them.

```bash
npm run build && npm start
curl -s localhost:8080/api/health | jq .dependencies.hcm
```

`/api/health` reports HCM `ok` **only when a user token was actually
obtained**. The gateway answers 200 to anything, so reachability was never a
claim worth making.

## How to test

```bash
npm run test:hcm
```

Runs Phase A and Phase B against the real sandbox. It is safe to run
repeatedly: every `clientReferenceId` is derived from one fixed visit id
(`s1-smoke-0001`), and it finds before it creates, so a tenth run creates no
records a first run did not. It never updates or deletes anything.

## Status

**Working against the sandbox.** Auth, household, individual, member,
beneficiary, task, referral, proximity search and `writeVisit` are all
implemented and all but one exercised live. See
`docs/reports/2026-12-22-s1-server.md` for what passed and what is blocked.

## What the sandbox does that the models do not predict

Each of these is in a comment at the line it affects. Collected here because
they are the things most likely to waste somebody's afternoon.

1. **MDMS is at `/mdms-v2/v2/_search`.** `/egov-mdms-service/v2/_search`,
   which `specs/SUMMARY.md` section f recommends, is an nginx 404.
2. **Household `_search` answers under `Households`** (plural) while the
   create answers under `Household` (singular).
3. **`/project/v2/_search` is 401** for our user; `/project/v1/_search` is
   fine.
4. **`/project/v1/_search` rejects a tenant-only filter** with
   `PROJECT_SEARCH_FIELDS`. It needs at least one real field — we send
   `startDate: 1`.
5. **`Task.address` is mandatory in practice.** It carries no `@NotNull` and
   the model calls it optional, but the service dereferences it unguarded:
   omitting it is a bare `NullPointerException`, not a validation error.
   `address.locality` inside it really is optional. `live.ts` therefore always
   sends an address.
6. **`VISITED` is not in the deployed `TaskStatus` enum.** It deserialises to
   null and surfaces as "status must not be null", which says nothing about
   the status. Our `HcmTaskStatus` type still lists it because the Java source
   in this repo does; do not use it.
7. **`HFReferral.projectId` is not optional in practice.** Omitting it makes
   the service NPE on `existingProjects`.
8. **A project whose `projectTypeId` is missing from MDMS cannot take a
   beneficiary at all** — `BeneficiaryValidator` resolves `beneficiaryType`
   from an MDMS-backed map and dereferences the result unguarded. This is
   exactly the state the SMC project is in; see the report.
9. **`project.relationship.validation` is ON.** A task whose project
   beneficiary does not exist is rejected with `NON_EXISTENT_RELATED_ENTITY`,
   not accepted-and-sorted-out-later as the repo default would have it. So the
   beneficiary must land before the task, and `writeVisit` awaits it.

### One of them is a leak, not a quirk

On a `VALIDATION_ERROR` the project service **echoes the entire request back
inside `Errors[0].message`**, including `RequestInfo.authToken` and the
logged-in user's `mobileNumber`. `http.ts` lifts out the `errorCode` and
`errorMessage` and discards the rest — discards rather than truncates, because
a truncated echo still begins with the token. Nothing else in this folder may
put an HCM message into a log line without going through `firstError`.

## Known issues

- **Writes are slow and the timeout is generous because of it.** A first write
  against a cold service can take 20–30 s. A write we gave up on still lands —
  a household member that "timed out" at 20 s was in the database — so the
  timeout is 60 s and retries rely on the deterministic `clientReferenceId`
  coming back as `DUPLICATE_ENTITY`.
- **No token refresh.** The sandbox issues 7-day tokens and the client
  re-mints 5 minutes before expiry by logging in again. The `refresh_token`
  grant is never used and its shape is still unverified.
- **Paths are hardcoded**, not read from `HCM-SERVICE-REGISTRY`. The registry
  is the right source and `SUMMARY.md` says so, but no registry record exists
  to verify the shape against, and a wrong guess there would break every call
  rather than one.
- **`memberRelationships` is never sent.** `relationshipType` is validated
  against an MDMS master whose codes we do not have, and a missing master
  fails the whole request.
- **`writeVisit` has not been run end to end against the sandbox.** Its
  individual steps all have, and `brain/` does not yet produce a `VisitResult`
  to feed it.
