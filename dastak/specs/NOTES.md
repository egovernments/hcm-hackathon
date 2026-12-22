# specs

`SUMMARY.md` is the HCM mapping: what Dastak has to call, what it has to send,
what HCM requires, and what happens to a door that is not a clean delivery.

**Every claim carries a file path and line number.** That is the rule for this
document. A statement about HCM without a citation is a guess, and the
difference matters when a guess costs a day of debugging at a hackathon.

It is written against **this repo snapshot**, not against the running sandbox.
Where the two could differ, that is an open question rather than an assertion.

## How to run

Nothing to run. It is prose.

## How to test

Against the sandbox, once `HCM_URL` and credentials exist. The open questions
are ordered by what they would cost us to get wrong, and the first five are
each settled by a single API call.

## Status

Complete for all seven areas: auth, the registry creates, the delivery
record, non-delivery outcomes, geo and the Postgres schema, campaign config,
and referrals.

Findings that shaped the design:

- **Household `_search` supports proximity search, and `searchRadius` is in
  kilometres** — 30 m is `0.03`. This means the duplicate check does not need
  raw SQL, which sidesteps the biggest open question.
- **`Task.status` is a closed Java enum**, not the MDMS-driven free text the
  checked-in OpenAPI claims. An unknown value fails as "status must not be
  null".
- **There is no `administrationStatus` or `reasonIfReferred` field.** Reasons
  live in `TaskResource.deliveryComment` (DB column: `reasonIfNotDelivered`)
  and in `additionalFields`.
- **Resources and status are coupled in both directions**, so a refusal must
  send no resources and a delivery must send some.
- **A task can never be an orphan**, so a skipped door has to mint a whole
  household, individual, member and beneficiary before its task.
- **Referring creates no task at all** — it is an HFReferral.

## Known issues

- The checked-in OpenAPI contracts under `health-campaign-services/docs/` are
  **stale** and contradict the Java models in several places. The models win,
  and the document says so where it matters.
- Two upstream inconsistencies we have to work around rather than fix:
  `INELIGIBLE` is missing from the no-resource status list the reference app
  depends on, and refusals are recorded as `BENEFICIARY_REFUSED` in the SMC
  flows but `ADMINISTRATION_FAILED` in the Polio ones.
- Several MDMS masters that govern allowed values are fetched at runtime and
  are **not in this repo** — relationship types, referral reasons, project
  types. Dastak reads them live and falls back to documented defaults.
- Nothing here has been verified against a live sandbox. The line numbers are
  exact for this snapshot and will drift if the upstream repos move.
