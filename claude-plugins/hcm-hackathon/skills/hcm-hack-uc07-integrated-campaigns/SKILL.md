---
name: hcm-hack-uc07-integrated-campaigns
description: Code map and design guide for hackathon use case 07 "Integrated Health Campaigns" in hcm-hackathon — how campaigns/projects are modelled and created (project service, project-factory), how the field worker app binds a user to a single active project and scopes sync and local data by projectId, and where a combined multi-campaign view could hook in (app, campaign-manager, health-dss). Use when designing or building multi-campaign, cross-project or combined views in HCM.
---

# UC07 — Integrated Health Campaigns

> "Teams running several campaigns in one area have to work in each one
> separately, with no combined view." (`hackathon/usecases.yml`, id "07";
> SPOC Subham, Andrew; SMEs Ghanshyam, Jojo, Rahul Nayak.)

Prefixes: `FWA`/`APP` as in other hcm-hack skills,
`HS` = `health-campaign-services/health-services`,
`PF` = `HS/project-factory`, `M19` = `DIGIT-Frontend/health/micro-ui-react19/web/packages/modules`.

## The core constraint

A field worker always has **exactly one active project**; every singleton
holds one project; nothing links two campaigns. But the data model allows
more: **households/individuals carry no projectId**, and one household can be
a `ProjectBeneficiary` of several projects (only `clientReferenceId` and
`voucherTag` are unique).

## Campaign / project model

- Models: `HS/libraries/health-services-models/src/main/java/org/egov/common/models/project/`
  — `Project` (`projectType`, `projectTypeId`, `referenceID` = campaignNumber,
  `parent`, `projectHierarchy`, `targets`, `additionalDetails`), `ProjectStaff`,
  `ProjectFacility`, `ProjectResource`, `ProjectBeneficiary`, `Task`.
  Changing a model means rebuilding `HS/libraries/` locally.
- Project service `HS/project`: `web/controllers/ProjectApiController.java`
  (`/v1|v2/_search` with `includeAncestors/Descendants`, `boundaryCode`,
  `referenceId`; staff/facility/beneficiary/task APIs). projectType validated
  against MDMS `HCM-PROJECT-TYPES.projectTypes`.
- Campaign creation `PF` (read `PF/CLAUDE.md` first):
  `src/server/controllers/campaignManage/campaignManage.controller.ts`
  (`/v1/project-type/{create,update,search,...}`); schema
  `src/server/config/models/campaignDetails.ts`;
  `src/server/utils/transforms/projectTypeUtils.ts` copies `deliveryRules[0]`
  into `project.additionalDetails.projectType`;
  `src/server/utils/processingResultHandler.ts` creates **one project per
  boundary node** (`parent` = parent boundary's project).
- `Project.parent` is the boundary tree *within* a campaign; campaign
  `parentId`/`isActive` in PF is edit-versioning. Neither links campaigns.

## Field worker app: one project at a time

- `APP/lib/blocs/project/project.dart` (`ProjectBloc`: `initialize`,
  `selectProject`) — finds ProjectStaff by user uuid, loads projects; on
  select sets hierarchy, boundaries, facilities, projectType, current cycle,
  FormConfig by `referenceID`.
- `APP/lib/pages/project_selection.dart` (initial route `select-project`) →
  `boundary_selection.dart`. No "switch project" in the drawer
  (`APP/lib/pages/authenticated.dart`).
- Persistence: `APP/lib/data/local_store/secure_store/secure_store.dart`
  (`selectedProject`, `selectedProjectType`, `isProjectSetUpComplete(projectId)`).
- Singletons seeded in `APP/lib/pages/home.dart` and `APP/lib/utils/constants.dart`
  (`setInitialDataOfPackages`); main one is `FlowBuilderSingleton` in
  `FWA/packages/digit_flow_builder/lib/utils/utils.dart`.
- Sync down per (projectId, locality):
  `APP/lib/blocs/projects_beneficiary_downsync/project_beneficiaries_downsync.dart`
  ↔ server `HS/referralmanagement/.../BeneficiaryDownsyncController.java`
  (`/beneficiary-downsync/v1/_get`). Households come by locality regardless of
  project; beneficiaries/tasks are filtered by projectId.
- Local tables with `projectId`: project_beneficiary, project_staff/facility/
  resource, task, referral, side_effect, hf_referral, downsync
  (`FWA/packages/digit_data_model/lib/data/local_store/sql_store/tables/`).
- Localisation is per campaign (`hcm-registration-<referenceID>`); MDMS
  searches use the env tenant, entities use `selectedProject.tenantId`.

## Web side

- campaign-manager `M19/campaign-manager/src/`: routes `pages/employee/index.js`;
  `MyCampaign.js`/`MyCampaignNew.js`, `NewCampaignCreate/CampaignDetails.js`,
  `components/CampaignSummary.js`; APIs in `hooks/services/useSearchCampaign.js`
  etc. The only multi-project code: `components/CommodityManagement/CommodityProjectContext.js`.
- health-dss scopes every dashboard to one `campaignNumber`
  (`pages/employee/ViewDashboard.js`). Use the React 19 tree, not the legacy copy.

## Design options (cheapest first)

1. **Read-only combined view** (web or app): query several projects a user is
   staff on / that share a boundary, merge per household. No model change.
2. **Combined household view in the app**: since households are project-free
   locally, join project_beneficiary + task across projectIds already synced;
   requires syncing more than one project's beneficiaries.
3. **Linked campaigns**: add a link (e.g. in `additionalDetails`) at
   creation in PF and surface it in campaign-manager — touches server config.

## Build / test

Flutter → `hcm-hack-verify`. PF → `yarn test` (jest, 62 tests in
`src/server/__tests__`). Project service → `mvn test`. React →
`npm run dev:campaign` / `dev:dss`. Docs: `PF/PROCESS_FLOW_DOCUMENTATION.md`,
`PF/ENTITIES_AND_CONTROLLERS_DOCUMENTATION.md`, `PF/db-diagram.md`,
`FWA/POLIO_GROUP_VACCINATION_DESIGN.md`, `APP/tech_document.md`.
