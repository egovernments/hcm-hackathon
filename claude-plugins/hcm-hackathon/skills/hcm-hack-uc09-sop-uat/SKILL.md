---
name: hcm-hack-uc09-sop-uat
description: Code map and design guide for hackathon use case 09 "Programme SOP to Automated Tests — a single click to campaign UAT" in hcm-hackathon — where a campaign's delivery rules, eligibility conditions and flow configs live (project-factory, campaign-manager, MDMS, field worker app), how the app evaluates them on device, and which existing tests, schemas and Postman collections can seed SOP checks and generated UAT. Use when checking campaign configuration against a programme SOP, or generating or running automated campaign UAT.
---

# UC09 — Programme SOP → Automated Tests

> "Campaigns are configured and configurations are checked against programme
> SOPs by hand, if at all." (`hackathon/usecases.yml`, id "09"; SPOC Subham,
> Andrew; SMEs Subhashini, Sandra, Ghanshyam, Rahul Nayak.)

Prefixes: `FWA`/`APP` as in other hcm-hack skills,
`PF` = `health-campaign-services/health-services/project-factory`,
`CM` = `DIGIT-Frontend/health/micro-ui-react19/web/packages/modules/campaign-manager/src`.

## What a "campaign config" is

- **Create/update API:** `PF/src/server/controllers/campaignManage/`
  (`/v1/project-type/{create,update,search,...}`). Body `CampaignDetails`:
  `projectType` (e.g. `LLIN-mz`), `hierarchyType`, `boundaries`,
  `startDate/endDate`, `resources[]` (facility/user/boundaryWithTarget files),
  `deliveryRules[]`.
- **deliveryRules[]** = copies of MDMS `HCM-PROJECT-TYPES.projectTypes`:
  `code`, `beneficiaryType`, `eligibilityCriteria[]`, `taskProcedure[]`,
  `resources[]`, `validMinAge/validMaxAge`, `cycles[].deliveries[]`
  (`deliveryStrategy`, `deliveryMethod`, `doseCriteria[]` →
  `condition` string + `ProductVariants[]`).
  `PF/src/server/utils/transforms/projectTypeUtils.ts` stores
  `deliveryRules[0]` as `project.additionalDetails.projectType` — what the
  device reads.
- **App/flow config:** MDMS `HCM-ADMIN-CONSOLE.{FormConfig, FormConfigTemplate,
  AppFlowConfig, TransformedFormConfig, ...}`; PF clones it per campaign
  (`PF/src/server/utils/appConfigCloneUtils.ts`).
- **No MDMS seed data in the repo** — real SOP-bearing configs are on the
  server (unified-dev/qa). Bundled samples: `APP/lib/sampleJsonConfigs/`.

## Existing validation (structure only — no SOP check exists)

AJV schemas `PF/src/server/config/models/campaignDetails.ts` (+ draft schema),
`PF/src/server/validators/campaignValidators.ts` (resources non-empty,
product variants exist), `PF/src/server/utils/deliveryMethodUtils.ts`,
`FWA/packages/digit_flow_builder/flow-config-schema.json` (draft-07 schema for
flow configs). UI-only checks: `CM/utils/setupCampaignHelpers.js` /
`setupCampaignValidators.js`.

## How conditions are written and evaluated

- **Console writes them:** `CM/pages/employee/deliveryRule/` (rule editor),
  `CM/utils/setupCampaignHelpers.js` — `processDoseCriteria` builds strings
  like `3<=ageandage<=11`, LLIN `MIN(CEIL(memberCount/N), max)`;
  `parseConditionAndCreateRules` parses back. Operators/attributes:
  `CM/configs/operatorConfig.js`, `attributeConfig.js` (moved to MDMS).
- **Device evaluates them:**
  `FWA/packages/digit_flow_builder/lib/utils/function_registry.dart`
  (`checkEligibilityForAgeAndSideEffect`, `hasEligibleProductVariants`,
  `checkAllDoseDelivered`, `hasRedoseForCurrentCycle`, `checkPolioEligibility`);
  `.../blocs/wrapper/computed_list_evaluator.dart` (`sanitizeCondition`:
  `and`→`&&` by string substitution, expands chained comparisons);
  parser `FWA/packages/digit_formula_parser/lib/src/`;
  `.../utils/conditional_evaluator.dart` for `@condition` visibility;
  `APP/lib/utils/eligibility_navigation_executor.dart`.
  Models: `FWA/packages/digit_data_model/lib/models/project_type/project_type_model.dart`.
- **Age is in months on device** (`totalAgeMonths`); SOPs usually say years.

## Test seeds

- `FWA/packages/digit_formula_parser/test/digit_formula_parser_test.dart` —
  best seed for condition-string tests (pure Dart, fast).
- `FWA/packages/digit_forms_engine/test/`; `APP/test/` (`utils/`, `unique_id_flow/`).
  `digit_flow_builder` has **no tests**; `APP/test/integration_test/` (+
  `APP/test_driver/`) is stale scaffolding.
- `PF/src/server/__tests__/` — 62 jest tests (e.g. `deliveryMethodUtils.test.ts`,
  `campaignUtils.appConfig.test.ts`).
- Postman: `PF/postman_collection.json`,
  `health-campaign-services/health-services/project/src/test/resources/postman/Project_Works.postman_collection.json`.
- API contracts: `health-campaign-services/docs/health-api-specs/contracts/`
  (`project.yml`, `stock.yml`, ...), `PF/swagger.yml`.
- No Playwright/Cypress/e2e anywhere; no campaign-manager unit tests.

## Design guidance

- Pipeline shape: **SOP (doc) → structured rules** (age bands, doses per
  cycle, product per band, max per household) → **diff vs projectType
  deliveryRules / FormConfig** → **generated test cases** (boundary values
  around each age band and member count) → **run** against the *same*
  evaluator the device uses (call `digit_formula_parser` / function registry
  from a Dart test), so tests catch real device behaviour.
- Condition strings are fragile (no spaces, `and` substitution, lowercase
  attribute codes) — parse with the existing code on both sides, don't regex.
- Assert on localisation codes (`HCM_DELIVERY_*`), not translated text.
- PF ships fallback `defaultProjectType` (`LLIN-mz`, `MR-DN`) — useful fixtures.

## Build / test

Dart tests → `hcm-hack-verify` (pinned Flutter 3.22.2). PF → `yarn test`
(Node 20). Docs: `PF/CLAUDE.md`, `PF/PROCESS_FLOW_DOCUMENTATION.md`,
`PF/GENERATION_FLOW_DOCUMENTATION.md`, `FWA/DIGIT_FLOW_BUILDER_CONFIG_DOCUMENTATION.md`,
`FWA/packages/digit_formula_parser/README.md`, `CM/../docs/designDocs/GROUP-VACCINATION-{HLD,LLD}.md`.
