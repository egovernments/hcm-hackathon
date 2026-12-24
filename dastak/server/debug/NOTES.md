# server/debug

The read-only **HCM check** page: did what Dastak pushed actually land in the
sandbox HCM? Page at `web/hcm-check/index.html`, served at `/hcm-check/`.

## How to open it

1. Set `CHECK_PASSWORD` (laptop: `dastak/.env`; sandbox: the server's `dastak/.env`, then redeploy).
   It is **not** an HCM login. Unset, the page cannot be opened and every
   `/api/debug/*` route answers 404.
2. Open `/hcm-check/` (deployed: `https://dastak-spare2.hack.digit.org/hcm-check/`) and enter the password.
   It sets an httpOnly, SameSite=Strict cookie, good for 8 hours. Changing the
   password signs everyone out. Ten wrong tries a minute from one address get a 429.

## What it shows

**Visits tab** — `GET /api/debug/hcm-check?limit=20` (max 100). For the last N
visits in Dastak's own record, searches HCM by `clientReferenceId` for the
household, individuals, members, beneficiaries, tasks and referrals, one search
per entity for all visits together. One row per visit; a tick when everything
sent was found, a cross when something is missing, `–` when none was expected,
`?` when the lookup failed. Click a row for each record: reference, found, HCM
id, and task status. A **closed household** has no endpoint of its own: it is a
task with status `CLOSED_HOUSEHOLD`.

**Raw data tab** — `GET /api/debug/hcm-raw?entity=<household|individual|member|beneficiary|task|referral>&limit=50&offset=0`.
Records of Dastak's campaign only, newest first, with a total per entity and
the full JSON on click.

| Entity | Scoped by (probed live, 23 Dec 2026) |
|---|---|
| task, beneficiary | `projectId` = the Community project in `config/tenants/kb.json` |
| referral | `projectId`, **as a string** (an array is a 400) |
| household | `boundaryCode` = the tenant's boundary. Never unfiltered: tenant `kb` has 1.4 M and the search times out |
| member, individual | **no** project or boundary filter exists. Reached through the households above: members by `householdId`, individuals by `id` |

HCM ignores `sortBy`, and its default order differs by entity, so the scoped
set is pulled whole (capped at 1000; `capped: true` and a `+` on the page when hit)
and sorted by `createdTime` here. Pulls are cached for 10 s.

**Field view** — `GET /api/debug/hcm-fields?visitId=<id>` (new, #274; the two
endpoints above are unchanged). Tapping a visit row loads it under the old
reference table. For that visit it returns:

- `records`: one table per HCM record, every field HCM returned
  (`additionalFields` entries as `additionalFields[<key>]`), each marked
  mandatory `Yes` (source `HCM` or `SMC campaign`), `No` or `Unconfirmed`,
  with `status` `ok` / `missing` / null. Mandatory fields that are empty, or
  that HCM did not return at all (`returned: false`), come first.
- `checklists`: per child with a project beneficiary, the campaign's
  eligibility checklist (and, for a dosed child, the delivery checklist): each
  question, required or not, the answer found in HCM and where.
- `services`: any checklist (service) record whose `referenceId` is one of the
  visit's references or HCM ids, with its definition's required flags.

The rules live in `config/hcm-fields/<sop>.json` (`smc.json` for kb), each with
its citation: HCM's own model and validators, or the campaign's MDMS form
config (`HCM-ADMIN-CONSOLE.FormConfig`, project `CMP-2026-12-22-000685`). A
field no rule covers is `Unconfirmed`, never guessed. Logic in
`field-rules.ts` (pure), lookups in `fields.ts`.

Checklist answers are looked for in the task's `additionalFields` under the
question code (where the reference app's transformer would put them) and in
service records. **Dastak writes neither**, so every child shows "Not saved in
HCM". Service paths are `/service-request/...`: `/health-service-request/...`
is a 404 on the sandbox.

## Rules it keeps

- **Read-only.** Only `_search` endpoints, through the one `LiveHcmClient`
  (`rawPost`): its token, its timeouts, no second login. No buttons write.
- **Nothing leaks.** An HCM failure is `lookup failed` in the page and the
  response; the log has the step and status only, never a body or token.
- Without live HCM credentials (fixture client) both endpoints answer 503 `lookup failed`.

## Dastak's stored references

Dastak's record (`server/db/visits.ts`) now keeps `sentRefs`: every
`clientReferenceId` a push used, by entity, whether or not HCM acknowledged it.
Without it a record that never landed would be missing from `hcmRefs` and could
not show as a cross. Visits filed before it existed fall back to `hcmRefs`.

## How to test

`npm test` (`debug.test.ts` and `fields.test.ts`, offline, fake HCM; the
fields fixture has one mandatory field empty and one child with no
eligibility answers). Live: with `dastak/.env`, push a
visit and read it back through both endpoints (done for H1 on 23 Dec: every
entity ticked, H1 the top row of each Raw table).

## Known issues

- Visits come from Dastak's own record. With `TEAMDB_URL` set (deployed) they survive a redeploy; on SQLite (no `TEAMDB_URL`) they are **wiped on every redeploy** and the Visits tab is empty after one until new visits are pushed.
- The login throttle keys on the client address; behind the sandbox proxy that may be one shared address.
- Counts and lists cover the 1000 newest scoped records at most.
- The field view's campaign rules were read from MDMS on 23 Dec 2026; if the
  campaign's form config changes, `config/hcm-fields/smc.json` must follow.
- A fully expanded visit is long on a phone (every audit field is listed, as asked).
