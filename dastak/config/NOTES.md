# config

Everything tenant-specific. No campaign value, product id, quantity rule or
SOP belongs in the code — it belongs in `tenants/<TENANT>.json`, and where HCM
knows the real answer, HCM wins.

- `index.ts` — the shape, the loader (picks the file from `TENANT`), the live
  overlay, and `quantityDue()`.
- `tenants/kb.json` — the hackathon sandbox tenant.
- `hcm-fields/<sop>.json` — which HCM fields are mandatory (HCM or the
  campaign's form config, each cited) and the campaign's checklist questions,
  for the HCM check page's field view. See `server/debug/NOTES.md`.
- `supervisor-flags.json` — the supervisor page's flag rules, thresholds,
  plain wording, "why it passed" lines, worker phones (empty: set them on the server, never
  commit one) and map area. See `server/supervisor/NOTES.md`.
- `supervisor-buildings.geojson` — OpenStreetMap building footprints for that
  area (ODbL), the fallback when Overpass does not answer. Fetched 23 Dec 2026.

**`projectId` and the `productVariantId`s are now the real ones**, read from
HCM on 22 Dec 2026 and verified by writing to them:

| Key | Value |
|---|---|
| `projectId` | `9dd5c232-2071-4edd-8307-bab285c0ef4d` — the **Community-level** project of campaign `Dastak_Dec_2026` (reference `CMP-2026-12-22-000685`, boundary `IN_KA_001_001_001_0001`) |
| SPAQ 1 | `PVAR-2024-09-23-000001` |
| SPAQ 2 | `PVAR-2024-09-23-000002` |

The campaign is a **chain of six projects**, one per boundary level; the other
five ids are listed in `server/hcm/NOTES.md`. The leaf is named here because
that is where the reference app files tasks. Change that one value to point
Dastak at a different patch of ground.

**The `sopScenarios` are still drafts** we wrote from the generic HCM
delivery flow — `normal_delivery`, `refusal`, `head_of_household_away`,
`health_referral`, each carrying `"draft": true`. They are not any real
campaign's SOP and must be replaced by the campaign's own before this goes in
front of a worker.

**Most of this file is a seed, not a source of truth.** HCM can answer nearly
all of it at runtime, and where it can, HCM wins:

| Key | Where the real answer lives |
|---|---|
| `projectId` | project staff search → project search. **Read by hand this pass**: `spare2_admin` has no project staff record, so the reference app's discovery path does not work for it. |
| `products` | `Project.additionalDetails.projectType...ProductVariants[]` |
| `quantityRule` | the project type's dose criteria |
| `duplicateRadiusM` | `HCM.APP_CONFIG.PROXIMITY_SEARCH_RANGE` — **it is `3000` for `kb`**, which is a 3 km radius and would make every door in the ward a match. `kb.json` keeps 30 m and the overlay is not wired, deliberately. |
| `mandatoryFields` | `HCM-ADMIN-CONSOLE.FormConfig`, filtered by project |
| `referral.fallbackReasons` | `HCM.REFERRAL_REASONS` |
| `hcmOutcomes` | nothing — the status enum is fixed, the choice is ours |
| `sopScenarios` | **nothing. This is the one thing HCM does not model.** |

That last row is why this folder exists. HCM has `eligibilityCriteria` and
`taskProcedure`, but they are free-text string arrays meant for a human to
read — nothing in HCM expresses "the worker must say how to wash the net" in a
form that can be checked. `sopScenarios` is genuinely ours, which is also why
`applyLiveOverlay` deliberately cannot overwrite it.

A useful confirmation from the research: the checked-in `LLIN-Default` project
type carries `taskProcedure: ["1 bednet is to be distributed per 2 household
members.", ...]` — our `quantityRule` is that sentence, structured.

`mandatoryFields` marks each required field with where it comes from. Only
`askByVoice: true` fields can ever become a spoken gap — a system-generated
individual id is mandatory for HCM and must never be asked at a door.

## How to run

Loaded at boot; the server logs the tenant, product count and scenario count.
`TENANT` selects the file and defaults to `kb`.

## How to test

```bash
cd dastak && npm run typecheck
node -e "console.log(require('./dist/config').loadTenantConfig('kb').tenantId)"
```

## Status

Shape, loader, overlay and `kb.json` are written, and `kb.json` now carries
the campaign's real project and product variant ids — `test:hcm` asserts both
against what HCM says, so a config that drifts from the campaign fails a test
rather than filing doors into the wrong project.

The overlay function still exists and still reads nothing: the two values that
most needed it were resolved by hand and pinned.

## Known issues

- `mandatoryFields` is drawn from the HCM mapping in `specs/SUMMARY.md`. Where
  that mapping has open questions, this list inherits them.
- `applyLiveOverlay` replaces whole keys rather than merging within them. That
  is deliberate — a product list half from HCM and half from placeholders would
  be worse than either — but it means a partial HCM read must not be passed in.
- No schema validation beyond a presence check at boot.
- **The referral reason → HCM `symptom` map is not here, and should be.** It
  lives in `server/hcm/write.ts` because this pass was scoped to changing only
  the project and product variant ids in `kb.json`. It belongs next to
  `referral`, whose `fallbackReasons` are Dastak's words (`child_sick`,
  `child_vomiting`, `allergic_reaction`) while HCM's master holds `SICK`,
  `FEVER`, `DRUG_SE_CC` and `DRUG_SE_PC`.
- **`hcmOutcomes` is now only half the story.** The delivery went per child,
  so the real outcomes are on `DeliveryLine.status` and the mapping that
  matters is `TASK_STATUS_BY_LINE` in `server/hcm/write.ts`. `hcmOutcomes`
  remains the coarse household summary. `ineligible.resources` is still
  `"required"` and still wrong — it must be `"empty"`, confirmed twice live —
  but nothing reads it, because the SMC campaign has no ineligible outcome.
