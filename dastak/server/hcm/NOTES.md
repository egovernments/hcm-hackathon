# server/hcm

The only place that talks to the sandbox HCM APIs at `HCM_URL`. Everything
else uses `client.ts` and the types in `contracts/`, and never builds an HCM
payload itself.

| File | What it is |
|---|---|
| `client.ts` | The `HcmClient` interface and its input/output types. The whole surface the rest of Dastak sees. |
| `write.ts` | `writeVisit` and `writeSkip` — one door turned into HCM records. **Both** clients run this, so the fixture and the sandbox cannot drift. |
| `live.ts` | The real client against `HCM_URL`. Paths, payload mapping, auth, `findVisit`. |
| `fixture.ts` | Fixed data, no network. Lets `brain/`, `duplicate/` and the phone app be built without the sandbox. |
| `http.ts` | The POST helpers. Also the only place HCM's error messages are made safe to log. |
| `auth` (inside `live.ts`) | Token minting and caching, and the `RequestInfo` envelope. |
| `boundary.ts` | The tenant's `boundaryCode`. Every household written without one is filed under it. |
| `refs.ts` | `clientReferenceId` derivation. Every record starts `dastak-`. |
| `geo.ts` | Distance in metres, shared by `live.ts` and `fixture.ts`. |
| `env.ts` | Reads `dastak/.env` without a dependency. Existing environment always wins. |
| `index.ts` | Picks `live` or `fixture` and exports the module's public surface. |
| `smoke.ts` | `npm run test:hcm`. The live checks, and the evidence behind the report. |

`live` is chosen only when `HCM_URL`, `HCM_USERNAME` and `HCM_PASSWORD` are
all set; otherwise the fixture, so the service still runs on a laptop with no
credentials. `DASTAK_HCM_CLIENT=fixture` forces the fixture.

## The campaign

**`Dastak_Dec_2026`, tenant `kb`.** Created by the organisers on 22 Dec 2026
and verified live the same day.

| | |
|---|---|
| Campaign reference | `CMP-2026-12-22-000685` |
| Project type | `MR-DN`, id `644c4356-5214-11ee-be56-0242ac120002` |
| `beneficiaryType` | **`INDIVIDUAL`** — the beneficiary is a **child**, not a household |
| Eligible ages | 3 to 62 months (`validMinAge` / `validMaxAge`) |
| Cycles | 1 × 3 deliveries (`DIRECT`, then two `INDIRECT`), `observationStrategy: DOT1` |
| Dose criteria | `3<=age and age<=11` → 1 × `PVAR-2024-09-23-000001` (SPAQ 1); `12<=age and age<=59` → 1 × `PVAR-2024-09-23-000002` (SPAQ 2) |
| Dates | 22 to 31 Dec 2026 |

### It is six projects, not one

One per boundary level, chained by `parent`, all sharing that campaign
reference:

| Project id | Level | Boundary |
|---|---|---|
| `595d7da2-6091-498a-82a4-816ec649d10e` | Country | `INA` |
| `8daf9dee-cbd5-47bc-8650-56d024c7370c` | State | `IN_KA` |
| `f426d48b-3637-443a-95dc-de7eea38f012` | LGA | `IN_KA_001` |
| `8832ea6b-255d-4519-a900-02f19e962697` | Ward | `IN_KA_001_001` |
| `7a1cc9ab-7a7d-4263-a02e-834d51cdd700` | Health Facility | `IN_KA_001_001_001` |
| **`9dd5c232-2071-4edd-8307-bab285c0ef4d`** | **Community** | **`IN_KA_001_001_001_0001`** |

`config/tenants/kb.json` names the **Community** one, because that is the leaf
and the leaf is where the reference app files tasks. Change that one value to
move Dastak to a different patch of ground.

**Find it by name, never by project type.** Tenant `kb` holds 11,096 `MR-DN`
projects — the older `SMCKarnataka` campaign is almost all of them — so a
search by `projectType` finds one of those first.

### `isTaskEnabled` is `false`, and it does not matter

Every project in this campaign carries `isTaskEnabled: false`. It is a flag
the Flutter app reads to decide which screens to show; the task service does
not look at it. Tasks were created against these projects without complaint.

## How to run

Needs `HCM_URL`, `HCM_USERNAME`, `HCM_PASSWORD` and `TENANT` — from the
environment in the sandbox, from `dastak/.env` locally. Nothing else reads
them and nothing ever logs them.

```bash
npm run build && npm start
curl -s localhost:8080/api/health | jq .dependencies.hcm
```

The endpoint is public and returns statuses only. To see why a dependency is
not `ok`, run `npm run test:hcm` with the same environment.

`/api/health` reports HCM `ok` **only when a user token was actually
obtained**. The gateway answers 200 to anything, so reachability was never a
claim worth making.

## How to test

```bash
npm run test:hcm
```

Offline checks run first and need no credentials: database TLS options, the
`422` refusal on `confirm`, and the duplicate check's boundary logic. Without
`HCM_URL`, `HCM_USERNAME` and `HCM_PASSWORD` the run stops there and exits 1.
`HCM_URL` is injected by the sandbox into deployed services only; on a laptop
it has to be added to `dastak/.env`.

Then live. Phase A is auth, health, the tenant inventory and M5. Phase B is the
campaign's own configuration and the traps. Phase C writes five of S4's
scripted households and a skip, finds each one again with its per-child
statuses, and checks the duplicate answer at a door Dastak wrote.

It is safe to run repeatedly: every `clientReferenceId` is derived from one
fixed visit id (`s1-smoke-0001`, override with `DASTAK_SMOKE_VISIT_ID`), and
it finds before it creates, so a tenth run creates no records a first run did
not. It never updates or deletes anything.

## Status

**73 passed, 0 failed** against the sandbox on 23 Dec, after the save went to
rounds (#300).

Earlier: **71 passed, 0 failed** against the sandbox on 23 Dec, with the absent
household (H10) in Phase C.

**An absent child is filed as `NOT_ADMINISTERED`, not `BENEFICIARY_ABSENT`.**
The sandbox names `BENEFICIARY_ABSENT` in its no-resource list, but its task
model cannot read it: the status arrives as null and the task is refused with
"status must not be null". That is why a phone visit with an absent child
failed to save four times on 23 Dec. Check e. (6) asks the sandbox which
statuses it can read, without writing: `BENEFICIARY_REFUSED`,
`NOT_ADMINISTERED`, `ADMINISTRATION_FAILED` and `CLOSED_HOUSEHOLD` yes;
`BENEFICIARY_ABSENT`, `BENEFICIARY_DIED` and `BENEFICIARY_MIGRATED` no. Every
task now carries `outcome` in its additional fields (delivered, refused,
absent), which is how an absent child is told apart in HCM.

Earlier: **63 passed, 0 failed** against the sandbox on 22 Dec. Writes there can time
out; an earlier run that day failed for that reason and passed on a rerun.

The database is used by `/api/health` alone and connects with TLS, certificate
not verified. See `pgConfigFor` in `server/db/pgConfig.ts`.

## How a visit becomes HCM records

The unit of work is a **child**, because `beneficiaryType` is `INDIVIDUAL`.

```
individuals + household  →  head member  →  other members  →  per child under five:
                                                               beneficiary  →  task | referral | nothing
```

Each arrow is a round (#300). Everything inside one round goes at once, and
the next round starts only when the whole round has finished. Children run
side by side, but each child's own records stay in order. The head member
goes alone because HCM refuses any other member of a household that has no
head yet (`HOUSEHOLD_DOES_NOT_HAVE_A_HEAD`), and the head is only stored when
its own create returns.

**How long a save takes**, 3 people with one dosed child, sandbox, 23 Dec:

| | one after another | in rounds |
|---|---|---|
| look up what is already saved | 0.14 s | 0.14–0.20 s |
| 3 individuals + household | 4 × ~0.07 s | 0.07–0.14 s, together |
| members | 3 × ~7.6 s | 7.1 s (head), then 8.1 s (other two, together) |
| beneficiary, task | 0.15 s + 0.06 s | 0.14 s + 0.06–0.11 s |
| **whole save** | **23.6 s** | **15.7 s** (two runs: 15.77, 15.73) |

**A member create takes about 7 s however it is sent**: with or without the
household and individual ids. The head member doesn't show up in a search until
its create returns. That is inside HCM, and it sets the floor: two member
rounds, about 15 s. Under 10 s would need either a faster member service or
the bulk member endpoint, which answers before it has validated anything (see
`specs/SUMMARY.md`, "Prefer the non-bulk endpoints").

| `DeliveryLine.status` | Beneficiary | Then | Resources |
|---|---|---|---|
| `delivered` | yes | task `ADMINISTRATION_SUCCESS` | 1 × the band's SPAQ variant |
| `refused` | yes | task `BENEFICIARY_REFUSED` | **none** |
| `absent` | yes | task `NOT_ADMINISTERED`, `outcome: absent` in the additional fields | **none** |
| `referred` | yes | `HFReferral` — **no task at all** | n/a |
| `not_due` | **no** | nothing. Registered as a member and owes no dose. | n/a |

A household where one child is dosed and a sibling is referred is therefore
not a special case: it is two independent per-child records under one
household. H11 proves the two-band case live (Tom SPAQ 1, Sara SPAQ 2, Anna
registered and not dosed).

### Checklist answers (#283)

Each child's task also carries the campaign's checklist answers in its
`additionalFields`, under the question codes from the campaign's form config,
as the reference app stores them (`checklist.ts`; mapping in
`config/hcm-fields/smc.json`, `save`). They ride on the task create request:
no extra HCM call.

| Code | Question | From | Saved for |
|---|---|---|---|
| `ec1` | Is the child sick? | `eligibility.sick` → `YES`/`NO` | every child with a task |
| `ec2` | Is the child having fever? | `eligibility.fever` | every child with a task |
| `ec3` | SPAQ for the first time? | `eligibility.spaqRecently`, inverted | every child with a task |
| `ec4` | Side effect after last cycle | nothing in the visit result: never saved | — |
| `ec5` | SP or CTX in the past 28 days | `eligibility.spOrCtx28d`, once the brain sends it | every child with a task |
| `ACTION1` | Give 2 AQ tablets to caregiver | SOP `normal.handover` covered → `true` | dosed child |
| `ACTION2` | Child's ID on the child card | Dastak cannot see it: never saved | — |
| `ACTION3` | Health talk on SPAQ days 2 and 3 | SOP `normal.health_talk` or `away.health_talk` covered → `true` | dosed child |

A null or unknown answer is left out, never saved as `NO`; a checkbox is only
ever saved ticked, as `true` (the reference app's value). A referred child
has no task: its eligibility answers go on the referral's `additionalFields`
instead, in the referral create request. `npm run test:hcm` writes visits
`s1-smoke-0001-chk` (dosed and refused) and `s1-smoke-0001-chkr` (referred)
and reads the answers back.

`writeSkip` follows the reference app's `closeHouseholdRegistration`
transformer exactly: household (`memberCount: 2`, the reference app's own
hardcoded value), one individual carrying `headName`, a member flagged head,
a beneficiary, and a `CLOSED_HOUSEHOLD` task with no resources. **No reason
reaches HCM** — the campaign configures none and the task has no comment
field.

### Resends create nothing

Every `clientReferenceId` is `dastak-<visitId>-<suffix>`, and every suffix
below the household is keyed on the child's `individualIndex` — not on the
order the writes happen in. So the same child always lands in the same place,
whether it is the only one at the door or the third of four, and whether the
first attempt died before or after the beneficiary.

**A resend looks before it writes.** `writeVisit` and `writeSkip` first call
`findVisit`, which searches every reference the visit could hold (household,
individuals, members, beneficiaries, tasks, referrals). A record already
there is used as it is, with its real id, and the write continues from the
first record not yet saved. This is needed because the household service
does not answer a second create with `DUPLICATE_ENTITY`: it answers
`HTTP 400 An unhandled exception occurred on the server`, which used to stop
every resend at the household.

If a create still fails, the plan looks once more before giving up: a write
we abandoned may have landed since. If the first lookup itself fails, every
step is sent as before, and the receipt says so in `notes`.

`DUPLICATE_ENTITY` is still read as **success**. A transient failure
(timeout, 5xx, `Failed to obtain JDBC Connection`) is retried once, if the
deadline below leaves time for it.

## What the sandbox does that the models do not predict

Each of these is in a comment at the line it affects. Collected here because
they are the things most likely to waste somebody's afternoon.

1. **MDMS is at `/mdms-v2/v2/_search`.** `/egov-mdms-service/v2/_search`,
   which `specs/SUMMARY.md` section f recommends, is an nginx 404.
2. **Household `_search` answers under `Households`** (plural) while the
   create answers under `Household` (singular). Likewise `Tasks` /
   `ProjectBeneficiaries` / `HFReferrals` on search.
3. **`/project/v2/_search` is 401** for our user; `/project/v1/_search` is
   fine.
4. **`/project/v1/_search` rejects a tenant-only filter** with
   `PROJECT_SEARCH_FIELDS`. It needs at least one real field — `name` for the
   campaign, `startDate: 1` for a sweep.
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
8. **`project.relationship.validation` is ON.** A task whose project
   beneficiary does not exist is rejected with `NON_EXISTENT_RELATED_ENTITY`,
   not accepted-and-sorted-out-later as the repo default would have it. So the
   beneficiary must land before the task, and `write.ts` awaits it.
9. **HCM validates nothing about the dose.** `doseCriteria` is campaign
   configuration the Flutter app reads; the task service never checks it. SPAQ
   2 for an eleven-month-old — outside every condition on the project — was
   accepted without comment. **The age band is entirely Dastak's job**, and
   reading the record back is the only way to prove it was right.
10. **`HFReferral.symptom` is unvalidated free text.** An invented
    `"child_vomiting"` was accepted. Tenant `kb`'s `HCM.REFERRAL_REASONS`
    master does hold four real codes (`SICK`, `FEVER`, `DRUG_SE_CC`,
    `DRUG_SE_PC`), so `write.ts` sends those, because a dashboard that groups
    referrals groups them by code.

### One of them is a leak, not a quirk

On a `VALIDATION_ERROR` the project service **echoes the entire request back
inside `Errors[0].message`**, including `RequestInfo.authToken` and the
logged-in user's `mobileNumber`. `http.ts` lifts out the `errorCode` and
`errorMessage` and discards the rest — discards rather than truncates, because
a truncated echo still begins with the token. Nothing else in this folder may
put an HCM message into a log line without going through `firstError`.

### And one that was fixed

**The MDMS gap is closed.** On the M1 pass, the SMC project type was absent
from `HCM-PROJECT-TYPES.projectTypes` for tenant `kb`, so no project
beneficiary could be created at all — `BeneficiaryValidator` resolves
`beneficiaryType` from an MDMS-backed map and dereferences it unguarded. The
organisers added it. `kb` now holds five project types: `MR-DN` (twice, under
different ids), `AZT`, `POLIO` and `Bednet`.

## Known issues

- **Writes are slow, so every call has its own timeout and a confirm has a
  budget.** A first write against a cold service can take 20–30 s, and a
  household member write has hung past 60 s. Each create gets 25 s and each
  search 10 s (`http.ts`), and one confirm or skip gets 50 s for all its calls
  together (`SAVE_BUDGET_MS` in `live.ts`), so the server answers before the
  phone's own 60 s wait runs out. A write we gave up on still lands; the
  phone's resend finds it by `clientReferenceId` and carries on from there.
- **A member create takes about 7 s on the sandbox** (#300), so a save is at
  least two member rounds, about 15 s. See "How long a save takes" above.
- **The sandbox is unstable under load.** `Failed to obtain JDBC Connection`
  came back as an HTTP 400 mid-run, with nothing wrong with the payload. The
  single retry in `write.ts` covers it; a demo should know it happens.
- **No token refresh.** The sandbox issues 7-day tokens and the client
  re-mints 5 minutes before expiry by logging in again. The `refresh_token`
  grant is never used and its shape is still unverified.
- **Paths are hardcoded**, not read from `HCM-SERVICE-REGISTRY`. The registry
  is the right source and `SUMMARY.md` says so, but no registry record exists
  to verify the shape against, and a wrong guess there would break every call
  rather than one.
- **`memberRelationships` is never sent.** `relationshipType` is validated
  against an MDMS master whose codes we do not have, and a missing master
  fails the whole request. So HCM knows who is in the household and not who is
  whose mother — `VisitIndividual.relationship` is heard and dropped.
- **The referral reason map is lossy and lives in code.** `child_vomiting` and
  `allergic_reaction` both become `DRUG_SE_CC`, because that is as fine as the
  MDMS master gets. The exact reason survives in `server/db`. The map belongs
  in `config/tenants/kb.json` next to `referral`; it is in `write.ts` only
  because this pass was scoped to changing the project and variant ids in that
  file.
- **One project id for the whole service.** `kb.json` names the Community
  project for `IN_KA_001_001_001_0001`. A real deployment resolves the
  worker's project from their staff record — which `spare2_admin` does not
  have — so every door Dastak files lands under that one community whatever
  its coordinates say.

## Revisit (`capture.householdId`)

`readHousehold` searches the household, its members, their individuals,
beneficiaries (by `beneficiaryId`) and tasks. `writeVisit` then creates only
what is missing: no second household, no second head, and no task for a child
already recorded as delivered. Existing rows are never updated, so
`memberCount` stays as it was. These searches have not been run against the
sandbox.
