# Dastak — scaffold, HCM mapping and contracts

**2026-12-22 · branch `dastak` · no features built, by design**

Dastak is a phone-first, hands-free web app for health campaign field workers.
At each door the worker speaks while a chest-mounted phone grabs stills; Claude
identifies the delivery scenario, checks the SOP was followed, turns transcript
and frames into HCM records, and reads the gaps back through an earphone.

This pass set up the service, mapped HCM and wrote the contracts. **Nothing in
the capture → Claude → HCM path is implemented.**

---

## What was created

Everything is under `dastak/`, plus this report.

| Path | What it is |
|---|---|
| `dastak/server/` | The deployable service. Express on `0.0.0.0:${PORT:-8080}`, serving the web app at `/` and `/api/health`. Empty subfolders `hcm`, `db`, `brain`, `duplicate`. |
| `dastak/web/` | The phone app: static, mobile-first, placeholder page showing service health and the five voice steps. Empty subfolders `voice`, `camera`, `visit`. |
| `dastak/contracts/index.ts` | `VisitCapture`, `DuplicateCheckRequest`/`Response`, `VisitResult`, `SkipRecord`, `Command` — shared by server and web so a breaking change fails to compile rather than failing at a door. |
| `dastak/config/` | Loader + `tenants/kb.json`: quantity rule, 30 m duplicate radius, 25 mandatory fields, outcome→HCM mapping, and four **draft** SOP scenarios. |
| `dastak/specs/SUMMARY.md` | The HCM mapping, ~1300 lines, a file path and line number behind every claim. |
| `dastak/SUBMISSION.md` | Persona, the five-step voice journey, what you need to try it, TODOs. At `dastak/` because the organisers' repo has no root template. |
| `dastak/Dockerfile` | Multi-stage, `node:20-alpine`, non-root, no secrets baked in. |
| `dastak/fixtures/` | Empty. Reserved for synthetic transcripts and HCM request/response pairs. |

Every folder has a `NOTES.md` with how to run it, how to test it, its status
and what is known to be wrong with it.

`.env.example` lists `ANTHROPIC_API_KEY`, `HCM_URL`, `DATABASE_URL`,
`HCM_USERNAME`, `HCM_PASSWORD`, `TENANT` (and `PORT`, `TEAM`). `.gitignore`
covers `.env`, `*.sqlite`, data dumps and captured frames — images are
blanket-ignored so a stray doorway frame cannot be committed by accident.

**The Anthropic key is read in `server/brain/` and nowhere else.** It is not in
the Dockerfile, not logged, and never sent to the browser.

---

## HCM findings

1. **Household `_search` supports proximity search, and `searchRadius` is in
   KILOMETRES** — 30 m is `0.03`. Verified directly: the formula uses `6371.4`
   (Earth radius in km) and the field's javadoc says "Kilometer". This means
   the duplicate check can read through `HCM_URL` instead of raw SQL.
2. **`Task.status` is a closed Java enum of 13 values**, not the MDMS-driven
   free text the checked-in OpenAPI claims. An unknown string deserialises to
   null and fails as "status must not be null" — baffling to debug at a door.
3. **There is no `administrationStatus` or `reasonIfReferred` field anywhere.**
   Reasons live in `TaskResource.deliveryComment` (DB column:
   `reasonIfNotDelivered`) and in `additionalFields`.
4. **Resources and status are coupled in both directions**: a refusal must send
   no resources, a delivery must send some. Sending the wrong one is a
   non-recoverable rejection.
5. **A task can never be an orphan** — so a skipped door must mint a household,
   head individual, member and beneficiary before its task, exactly as the
   reference app does for a closed household.
6. **Referring creates no task at all.** `BENEFICIARY_REFERRED` exists in the
   enum but nothing in HCM or the app ever writes it; a referral is an
   `HFReferral`, and the app's "referred" tag is a derived UI state.
7. **Delivery rules come free with the project** — cycles, dose criteria,
   eligibility conditions and product quantities are embedded in
   `Project.additionalDetails.projectType`, so one project search gets them.
8. **`age` in eligibility conditions is in MONTHS**, derived from
   `dateOfBirth`, and the conditions serialise their `and` with no spaces
   (`0<=ageandage<=59`).
9. **A field worker finds their project** via project staff search on their own
   uuid, then project search on the returned `projectId`.
10. **Two upstream inconsistencies we work around**: `INELIGIBLE` is missing
    from HCM's no-resource status list that the reference app relies on, and
    refusals are `BENEFICIARY_REFUSED` in SMC but `ADMINISTRATION_FAILED` in
    Polio.

Full detail with citations is in `dastak/specs/SUMMARY.md`, sections a–g.

---

## Verification

| Check | Result |
|---|---|
| Clean `npm ci` | Pass. 97 packages, 0 vulnerabilities. |
| `npm run typecheck` | **Pass, no errors.** |
| `npm run build` | Pass. |
| Server with **no env vars at all** | Starts, logs the tenant config, does not crash. |
| `curl /api/health` with no env | **HTTP 200**, `hcm: "not set"`, `database: "not set"`. |
| `curl /api/health` with unreachable deps | **HTTP 200**, both `"unreachable"`, server still alive afterwards. |
| `curl /` | HTTP 200. |
| Secrets in health output | None. Only `host:port` is echoed, never the URL — `DATABASE_URL` carries a password. |
| Container layout | Simulated: `npm ci --omit=dev` + `dist/` + `web/` + `config/` in the Dockerfile's final-stage layout, served correctly on a non-default port. |
| **`docker build`** | **Not run — the Docker daemon is not running on this machine.** The layout simulation above is the substitute; the image itself is unverified. |
| `git status` | Clean. |
| `git ls-files` | 29 files under `dastak/`. No `.env`, no `*.sqlite`, no frames, no `node_modules`. |
| `.gitignore` behaviour | Verified by creating `.env`, `test.sqlite`, `frames/door.jpg` — all ignored; `.env.example` still trackable. |
| Config loader | Exercised: quantity rule gives 1→1, 3→2, 5→3, 7→4 nets. Live overlay replaces `projectId` and `duplicateRadiusM` while leaving `sopScenarios` intact. |

Local Node is v24; the Dockerfile targets `node:20-alpine` and
`engines` is `>=20`.

### Git

Seven commits on `dastak`, pushed. `git ls-remote` confirms
`refs/heads/dastak` matches local `HEAD`. Nothing was pushed to `main` and no
other remote branch was created.

One oddity worth knowing: this snapshot's fetch refspec is pinned to
`+refs/heads/main:refs/remotes/origin/main`, so `origin/dastak` never appears
as a local tracking ref even after a successful push. `git ls-remote` is the
reliable check. I left the config alone rather than changing repo-level
settings.

---

## Open questions

Ordered by what they would cost us to get wrong. The first five are each
settled by a single API call once the sandbox is reachable.

1. **Does `DATABASE_URL` reflect records written through `HCM_URL` during the
   event, or is it a static snapshot?** This decides where the duplicate check
   reads from. If static, a Postgres-only check would confidently say "clear"
   at a door we served an hour ago. **Mitigated** by preferring household
   `_search` with `searchRadius: 0.03`, which reads whatever database
   `HCM_URL` writes to and is correct either way.
2. **Is tenant `kb` provisioned, and with what?** The string `kb` does not
   appear anywhere in this repo — committed environments use `mz` and
   `default`. Downstream: which project, product variants and boundary codes
   exist.
3. **Is the project's `beneficiaryType` `HOUSEHOLD` or `INDIVIDUAL`?** It
   decides whether `ProjectBeneficiary.beneficiaryId` points at a household or
   a person — completely different record shapes from the same conversation.
   The retrieval path is known; the value is not.
4. **Which validation flags are on?** `project.relationship.validation` and
   `household.member.relationship.validation` both default to `false`, and
   when off a household member can persist with its parent links silently
   unset. We send payloads valid under the strict reading regardless.
5. **Does the sandbox's no-resource status list include `INELIGIBLE`?** In-repo
   it does not, which would make the reference app's own ineligible tasks fail
   on upsync. We send resources; one probe settles it.
6. **Does the gateway overwrite `RequestInfo.userInfo` from the token?** If it
   does not, omitting `userInfo.uuid` NPEs in household, individual and
   project — they do not null-guard. We always send a full `userInfo`.
7. **Which roles can create households, individuals and tasks?** No
   `ACCESSCONTROL-ROLEACTIONS` data is in the repo.
8. Smaller: the real `HCM.HOUSEHOLD_MEMBER_RELATIONSHIP_TYPES` and
   `HCM.REFERRAL_REASONS` masters are runtime-only (a missing relationship
   master fails the **whole request**, so we omit `memberRelationships`
   entirely for now); `/egov-mdms-service/v2/_search` is not in the gateway's
   open-endpoint whitelist; no `serviceRegistry` or `FormConfig` record is
   checked in to verify shapes against; token refresh is unverified.

---

## What is deliberately not built

The brief was to scaffold, map and contract only. So there is no speech
recognition, no camera capture, no Claude call, no HCM write and no duplicate
query — only the folders, notes and contracts they will be written against.

Two things are **drafts that must be replaced**, both flagged in the config
with `"draft": true` and in `SUBMISSION.md`:

- The four SOP scenarios (`normal_delivery`, `refusal`,
  `head_of_household_away`, `health_referral`) were written from the generic
  HCM delivery flow, **not from any real campaign SOP**.
- `projectId` and every `productVariantId` in `kb.json` are placeholders.

Notably, the SOP is the one thing in the config that HCM cannot supply. HCM
has `eligibilityCriteria` and `taskProcedure`, but they are free-text arrays
for a human to read — nothing in HCM expresses "the worker must say how to
wash the net" in a form a machine can check. That gap is the reason Dastak
exists, and it is why `applyLiveOverlay` deliberately cannot overwrite
`sopScenarios` while it overlays everything else from HCM.
