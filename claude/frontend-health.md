# DIGIT health frontend: context for coding agents

Repo: `hcm-hackathon/DIGIT-Frontend` (vendored). Written from code reading on branch `the-daily-dozen`; nothing was built or run.
"(inferred)" marks claims not confirmed in code. `W` = `DIGIT-Frontend/health/micro-ui-react19/web`.

## Layout

| Path | What |
|---|---|
| `W` | **Active app**: React 19, react-router-dom 6, TanStack Query 5, webpack 5, npm/yarn workspaces |
| `DIGIT-Frontend/health/micro-ui` | Sibling older app (inferred legacy; not analysed) |
| `hcm-hackathon/DIGIT-Frontend-core` | Separate core frontend (not analysed) |
| `W/src` | Shell: `index.js` (entry), `Customisations/` (empty registry stub), `globalConfig.js` (not imported anywhere found), `setupProxy.js`, `ComponentRegistry.js` |
| `W/packages/modules/*` | Local feature modules (below) |
| `W/packages/css` | `@egovernments/digit-ui-health-css`: SCSS + Tailwind (`src/index.scss`, `components/`, `pages/`) |
| `W/builds/<variant>` | Per-variant `index.js`, `package.json`, `public/` |
| `W/docker` | Multi-variant `Dockerfile`, nginx template |
| `health/micro-ui-react19/{docs,README.md,Jenkinsfile}` | Release notes, docs. Jenkinsfile references `./build/build-config.yml`, which is absent in this vendored copy |

The `builds/README.md` / project README are partly stale (they say `health/micro-ui/web`, list three variants, one local module). Trust the code.

External npm packages (not in this repo): `digit-ui-module-core` (`DigitUI` shell, login, home, sidebar), `digit-ui-libraries` (`window.Digit`: hooks, services, storage), `digit-ui-components` / `digit-ui-react-components` (UI kit), `digit-ui-module-workbench` (MDMS, boundary screens).

## Modules

Each builds to `dist/main.js`; the app imports **dist**, via aliases in `W/webpack.common.js`. Editing `src/` needs a module rebuild or watcher.

| Folder (`W/packages/modules/`) | Package | Route segment | What it does | Init export |
|---|---|---|---|---|
| `campaign-manager` | `...module-campaign-manager` | `campaign/` | Campaign create/edit, boundaries, delivery rules, uploads, app (field form) configuration, checklists, attendance registers, commodity/stock, reports config, templates, severity rulesets | `initCampaignComponents` |
| `pgr` | `...module-health-pgr` | `pgr/` | Complaints: create, inbox, details/workflow | `initPGRComponents` |
| `health-hrms` | `...module-health-hrms` | `hrms/` (inferred name) | Employees: create/edit, inbox, details, campaign assignment | `initHRMSComponents` |
| `health-payments` | `...module-health-payments` | `payments/` (inferred name) | Attendance registers, bill generation/verification/approval, payment setup | `initPaymentComponents` |
| `health-dss` | `...module-health-dss` | `dss/` (inferred name) | Campaign dashboards (L1/L2 drill-down), maps, user activity, reports | `initDSSComponents` |

Common module anatomy: `src/Module.js` (root component + registry), `src/pages/employee/index.js` (routes), `src/components`, `src/hooks`, `src/services` (not campaign-manager; it uses `hooks/services`), `src/configs` or `src/config` (inbox/form configs, `UICustomizations.js`), `src/utils`.

## Variants (`W/builds/`)

| Variant | `enabledModules` | Local modules imported | Context path fallback |
|---|---|---|---|
| (default) `W/src/index.js` | Utilities, Workbench, Campaign, Payments, PGR, HRMS, DSS | all five + workbench | `payments-ui` |
| `workbench-ui` | assignment, Workbench, Utilities, Campaign | campaign | `workbench-ui` |
| `console` | assignment, Workbench, Utilities, Campaign, DSS, PGR, HRMS | campaign, dss, pgr, hrms | `console` |
| `core-ui` | assignment, Utilities | none | `workbench-ui` |
| `dashboard-ui` | Utilities, DSS | dss | `dashboard-ui` |
| `payments-ui` | Utilities, Payments, PGR, HRMS | payments, pgr, hrms | `payments-ui` |

A variant is applied by copying its `index.js` over `W/src/index.js` and `package.json` over `W/package.json` (the `Dockerfile` does this, plus `public/*`). `workbench-ui/webpack.override.js`: no importer found.
To change entry behaviour for all variants, edit **each** `builds/*/index.js` and `src/index.js`.

## Boot, registration, routing

Boot (`src/index.js`): `initLibraries()` -> dynamic `import()` of modules with `Promise.allSettled` (a failed module only logs) -> each `init*Components()` -> `initTokens()` -> `<DigitUI stateCode enabledModules defaultLanding="employee">`.

`window.contextPath` and `stateCode` come from `window.globalConfigs.getConfig(...)`, a script loaded by `public/index.html` (`REACT_APP_GLOBAL`).

Registration (in each `Module.js`):
- `componentsToRegister` map -> `Digit.ComponentRegistryService.setComponent(key, comp)`.
- Keys core looks up: `<Code>Module` (e.g. `CampaignModule`) and `<Code>Card` (inferred core contract).
- MDMS/form configs refer to components by these string keys, so renaming a key can break screens silently.
- Hooks/utils overrides are written onto `window.Digit.Hooks|Utils`; table/inbox behaviour goes through `Digit.Customizations.commonUiConfig` <- `UICustomizations`. `window.Digit` is global and shared across modules.
- A new module must be: a workspace in `package.json`, an alias in `webpack.common.js`, imported and initialised in the entry file(s), listed in `enabledModules`, added to `build:packages` and `start-dev.js`, and enabled for the tenant in MDMS (tenant part inferred).

Routing:
- URL: `/<contextPath>/employee/<module>/<page>?query`. State passes mostly through query params (`campaignNumber`, `tenantId`, `key` = wizard step).
- Routes: `<module>/src/pages/employee/index.js`, RR6 `<Routes>` with relative paths. The large `<Switch>/<PrivateRoute>` block below it in campaign-manager is **commented-out dead code**; do not edit it.
- Pages are loaded with `lazyWithFallback`. New campaign page = lazy import + `<Route>` + `CampaignBreadCrumb` entry, all in that file.
- Some paths hardcode `workbench-ui` (`CampaignCard.js` campaign-home link, breadcrumb hide checks, `webpack.dev.js` publicPath/historyApiFallback).

## API, MDMS, localization, state

| Topic | Convention |
|---|---|
| Reads | `Digit.Hooks.useCustomAPIHook({url, params, body, changeQueryName, config:{select, enabled}})` |
| Writes | `Digit.Hooks.useCustomAPIMutationHook(req)`; some code uses `Digit.CustomService` (inferred) |
| Caching | Hook results are cached; pollers set `options:{useCache:false}` (`health-dss/src/hooks/useReportsInProgress.js`) |
| Auth | Libraries attach `RequestInfo` (inferred); user in `Digit.SessionStorage "User"` |
| Main services | campaign: `/project-factory`, `/boundary-service`, `/localization`, `/product`, `/stock`, `/facility`, `/excel-ingestion`, `/dashboard-analytics`; payments: `/health-expense*`, `/health-attendance`; hrms: HRMS context path; dss: `/dashboard-analytics`, `/airflow-trigger-api` |
| MDMS v2 | `/<mdms-v2>/v2/_search` with `MdmsCriteria{tenantId, schemaCode:"<module>.<master>", filters}`; helper `campaign-manager/src/utils/getMDMSUrl.js` (`getMDMSUrl(true)`) |
| MDMS v1 | `Digit.Hooks.useCustomMDMS(tenantId, moduleName, [{name}])`, context `egov-mdms-service`; with `{schemaCode}` as last arg for v2 (payments) |
| Service paths | Overridable via `globalConfigs` (`MDMS_*_CONTEXT_PATH`, `PROJECT_SERVICE_PATH` default `health-project`, HRMS context) |
| i18n load | `Digit.Services.useStore({stateCode, moduleCode:[...], modulePrefix, language})` in `Module.js`. Campaign: `campaignmanager, admin-schemas, checklist, appconfiguration` with prefix `hcm` (server modules `hcm-*`, inferred) |
| i18n keys | `t("KEY")`; campaign-manager keeps constants in `src/utils/i18nKeyConstants.js` (`I18N_KEYS.<GROUP>.<NAME>`). Strings live in the localization service, not the repo. A missing key renders as the raw key |
| State | Campaign wizard: Redux Toolkit `src/store/campaignStore.js`, persisted to IndexedDB, hydrated by `HydrationGate`; reset when leaving create/setup/update routes. Elsewhere: `Digit.SessionStorage` |

## Severity rulesets / Next Best Action (team branch)

Commits `09deef8`, `44fdb80`, `9c97f9d`. All under `W/packages/modules/campaign-manager/`.

| File | Role |
|---|---|
| `src/pages/employee/NewCampaignCreate/SeverityRulesets.js` | The screen: form, checks, messages |
| `src/utils/severityRulesetApi.js` | Loads the campaign's ruleset (its own, else a copy of the default) and saves it; does not save over a newer version |
| `src/pages/employee/NewCampaignCreate/CampaignDetails.js` | Card with a button to `severity-rulesets?campaignNumber&tenantId`: "Configure severity rulesets", or "Edit severity rulesets" once the campaign has a ruleset of its own (also one made by `engine/autofill.py`) |
| `src/pages/employee/index.js` | Lazy route `severity-rulesets` + breadcrumb |
| `src/utils/i18nKeyConstants.js` | `I18N_KEYS.SEVERITY_RULESETS.*`, `CAMPAIGN_CREATE.HCM_SEVERITY_RULESETS_{HEADING,DESC,BUTTON}` |
| `severity-rulesets-i18n-en.json` | English strings for upload to localization; also the page's fallback texts |

**Status: reads and writes the campaign's ruleset in MDMS** (schema `HCM.NBA_RULES`, used by `recommendation-engine/`; not the `insights-engine/` format). Create and update work on the sandbox with an MR-DN campaign; the engine's `check()` accepts a ruleset made by the page's code (tested with the AZT defaults).
- Default rules belong to a campaign type: `<type>.DEFAULT`. The campaign's own copy is `<type>.<campaign number>`.
- Load: find the campaign's type in project-factory, then its own record, else an unsaved copy of the type's default. No default for the type: the page says so. The first save makes the campaign's own record, also when nothing was changed. Save: `_create` the copy, or `_update` it with the ruleset `version` + 1. The default is never changed here. After a save, or when nothing changed, the page goes back to the campaign, like the other cards.
- Editable per rule: on/off, severity, limits, further severities (`levels`), the standard action and actions for a cause (`plansByCause`). A further severity looks at the rule's own measure in one direction (`LEVEL_CONDITION`): only its number and severity are chosen. Each severity is used once per rule, so there are at most four lines; every line can change to a severity that no other line has. An action for a cause picks one from a short list (`CAUSE_CONDITIONS`). Both can be deleted; one from the defaults can have more conditions, joined by "and", of which only the numbers can be changed. A rule shows `levels` or `plansByCause`, whichever it has; both if it has both (COVERAGE_BELOW_PLAN and NO_DELIVERIES in the AZT, Bednet and POLIO defaults); `levels` if it has neither. Not editable: the name, the issue and detail texts, effect and team hours (a new action for a cause gets the standard effect + 0.1), `lowerWhen...`. An action may use the words its rule knows (`FACTS` in `severityRulesets.js`; a test compares it with `RULES` in the engine).
- Rules cannot be added, deleted or renamed here, only switched on and off (user decision, 23 Dec). The engine needs exactly its 13 rules.
- Layout: a note on how the rules are used (`HCM_SEVERITY_INTRO`; true for campaigns that `recommendation-engine` runs, not for the `insights-engine` job, which has its own rules), then one card per rule (name, a sentence saying when it fires, on/off); a click opens it. An opened card always starts with a note on what the rule affects in the next best action (`HCM_SEVERITY_INFO_<ruleId>`; change it when the engine's check changes). Every severity and every action is the same kind of row: a sentence with fields, its result, Delete. The sentences are the texts `HCM_SEVERITY_WHEN_<ruleId>` and, for conditions, `HCM_SEVERITY_IF_<fact>_<MIN|MAX>`. A part in `[ ]` is left out when its value is 0.
- A changed rule gets `version` + 1: supervisors answer each version of a rule once.
- The campaign's dates and status are copied at the first save only. Later changes are filled in by `engine/autofill.py`, which does not write to a shared environment.
- If someone saved a newer version meanwhile, nothing is saved and the page says so.
- Logic: `src/utils/severityRulesets.js`; `copyForCampaign` must stay like `fill()` in `recommendation-engine/engine/autofill.py`. Test, from the module folder: `node --test "src/**/*.test.mjs"` (reads the default rules files and `ruleset.py` of the engine). CI: `.github/workflows/console.yml` runs every `src/**/*.test.mjs` of this module; it does not build the console.
- Needs in the tenant's MDMS: the schema, one default record per campaign type (files so far: AZT, Bednet, MR-DN, POLIO in `recommendation-engine/mdms/rules/`; none for Immunisation, CO-DELIVERY and Oncho, which also have campaign templates), and create/update rights for the role.

**Deploying the console:** `W/Dockerfile`, `W/.dockerignore` and `W/docker/nginx.deploy.conf.template` serve `/workbench-ui/` and forward everything else to `HCM_URL` (required). Deployed on the hackathon server with `hack-deploy console` (default size is enough). New version: `git pull`, then the same command in `W`.

**Backend that exists** (`health-campaign-services/`): engine `insights-engine/`, DAG `utilities/airflow-dags/dags/supervisor_next_best_action_daily.py` (+ `supervisor_next_best_action/db_store.py`), tables and views in `recommendation-engine/engine/postgres_tables.sql`.
- Reads rules from MDMS v2 schema `HCM-INSIGHTS.Ruleset`: one record per campaign (`campaignNumber`, `rules[]`), else the `DEFAULT` record. Rule fields: `ruleId, version, isActive, severity, group, subject (BOUNDARY|TEAM), condition {metric, operator, threshold, unit}, params, preconditions, title, evidence, action`. The schema is `insights-engine/mdms/ruleset-schema.json`; default rules are `insights-engine/mdms/default-ruleset.json`.
- The DAG writes the `nba` tables of `recommendation-engine/` directly, which its app service and the Superset views read.
- No frontend code reads those insights.

**Gap to close when wiring (model mismatch):**
- Engine rule has **one severity and one threshold** per `ruleId` (ids look like `R01`). The UI holds four thresholds/actions per numeric rule. Agree on one model first (e.g. distinct `ruleId` per severity, or change the engine).
- UI records lack `condition.metric`, `operator`, `unit`, `subject`, `group`, `evidence`, `version`; UI ids are not known to match MDMS `ruleId`s. Preserve those fields on update. The engine rejects a changed rule that keeps its `version`, so an edit must raise `version`.
- Likely shape (inferred): read/write MDMS v2 `HCM-INSIGHTS.Ruleset` filtered by `campaignNumber` (one record per campaign, `rules` array), with `useCustomAPIHook` as `CampaignDetails.js` does for reports config; also check the tenant the DAG reads equals the one the UI writes.
- `/mdms-v2` is already in the dev proxy. A new recommendations API would need adding to the `webpack.dev.js` proxy list.

## Run, build, test (from `W`)

| Task | Command |
|---|---|
| Install | `yarn install` |
| Dev | `yarn start` -> `start-dev.js`: builds packages if any `dist` is missing, then watches all packages + webpack on :3000, served at `/workbench-ui/` |
| Proxy target | `REACT_APP_PROXY_API` in `W/.env` (read by `webpack.dev.js`). `REACT_APP_PROXY_URL` in the other `.env.*` files does nothing here: only the unused `setupProxy.js` reads it |
| Global config | `REACT_APP_GLOBAL` in `W/.env`, e.g. `/globalConfigs.js` = `W/public/globalConfigs.js` (local file, not committed). Its tenant and MDMS path must belong to the same server as the proxy target. Restart after changing `.env` |
| One module | `npm run dev:campaign` (`dev:pgr`, `dev:hrms`, `dev:payments`, `dev:dss`, `dev:css`) |
| Prod build | `yarn build` -> `build:packages` then `webpack.prod.js` into `W/build` |
| Bundle analysis | `yarn build:analyze` |
| Docker | `W/docker/Dockerfile`, `--build-arg BUILD_VARIANT=...` (context: `DIGIT-Frontend`), Node 20 |
| Tests / lint | No test files or test script found. Verify by building the module and exercising the page |

- Env keys: see `W/.env.example`; `.env` is git-ignored.
- `clean` / `cleancmd` scripts delete `node_modules`, `dist`, `build`.
- Dev server only reloads manually (`liveReload:false`).

## Where to change X

Paths relative to `W`; `CM` = `packages/modules/campaign-manager/src`.

| Change | Where |
|---|---|
| Campaign routes, breadcrumbs | `CM/pages/employee/index.js` |
| Campaign component registry, i18n modules | `CM/Module.js` |
| Home cards/links | `CM/components/CampaignCard.js`; other modules: `components/*Card.js` |
| Campaign overview page (cards) | `CM/pages/employee/NewCampaignCreate/CampaignDetails.js` |
| Create/setup wizard | `NewCampaignCreate/CreateCampaign.js`, `pages/employee/SetupCampaign.js`, `CM/configs/CampaignConfig.js`, `CampaignCreateConfig.js` |
| Delivery / cycle rules | `CM/pages/employee/deliveryRule/`, `deliverySetup/`, `CycleConfiguration.js` |
| Field app configuration | `CM/pages/employee/NewAppConfiguration/` |
| Uploads | `NewCampaignCreate/{NewUploadScreen,UnifiedUploadScreen}.js`, `CM/configs/*UploadConfig.js` |
| Commodity/stock | `CM/components/CommodityManagement/` (see `DATA_FLOW.md`) |
| Severity rulesets | `NewCampaignCreate/SeverityRulesets.js` |
| Inbox/table behaviour | `<module>/src/configs` (or `config`) `UICustomizations.js` / `UIcustomizations.js` (casing varies) |
| API hooks | `CM/hooks/` (`index.js`, `services/`); `<module>/src/{hooks,services}` |
| Translation keys | `CM/utils/i18nKeyConstants.js` + upload strings to localization |
| Styles | `packages/css/src/` |
| Enabled modules / boot | `src/index.js` and `builds/*/index.js` |
| Dev proxy | `webpack.dev.js` |
| Dashboards | `packages/modules/health-dss/src/{pages,components}` |

## Uncommitted local changes (do not commit or discard)

Likely local dev setup (inferred):

| File | Change |
|---|---|
| `W/builds/*/public/index.html` (5), `DIGIT-Frontend-core/micro-ui/web/public/index.html` | Global config `<script src>` changed for local dev |
| `W/src/globalConfig.js` | Rewritten for local dev, context `workbench-ui`; removes the `initGlobalConfigs` export |
| `W/start-dev.js` | Raises Node heap (`--max-old-space-size=6144`) for the dev processes (webpack OOM) |

## Pitfalls

- Stale `dist/` = your source change does not show up.
