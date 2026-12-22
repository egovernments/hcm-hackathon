---
name: hcm-hack-stack
description: Orient in the hcm-hackathon repo (flat snapshot of the eGov HCM stack) — where each module really lives and how to install, run, build and test each stack (Flutter field worker app, Java/Node backend services, React 19 micro-ui, UI libraries, helm). Use when starting work in hcm-hackathon, when asked where something lives, or before building or running any part of it.
---

# HCM hackathon stack map

The repo is a **flat snapshot** of six eGov repos (no submodules, no upstream
link). The root `README.md` has the provenance table and the full "where each
module lives" table — read it before guessing a path.

## Traps first

- **Two frontend trees.** Work in `DIGIT-Frontend/health/micro-ui-react19/`.
  `DIGIT-Frontend/health/micro-ui/` is the legacy copy — except **microplan**,
  which exists only there.
- **workbench** source (and the boundary screens) is in
  `DIGIT-Frontend-core/micro-ui/web/packages/modules/workbench`, not in the
  React 19 tree.
- **No MDMS seed data** in the repo. projectTypes, FormConfig, dashboard chart
  configs and localisation live on the server (dev proxy default
  `https://unified-dev.digit.org`; APK CI default `https://unified-qa.digit.org/`,
  tenant `mz`, hierarchy `CONSOLEHCM`).
- **Never add** `health-campaign-devops/infra-as-code/terraform/dev/terraform.tfstate`
  — it is deliberately excluded (live cluster credential).
- Existing in-repo guides — read the one for the area you touch:
  `health-campaign-field-worker-app/packages/digit_flow_builder/CLAUDE.md`,
  `health-campaign-services/health-services/project-factory/CLAUDE.md`,
  `health-campaign-services/health-services/excel-ingestion/CLAUDE.md`,
  `DIGIT-UI-LIBRARIES/react/CLAUDE_UNDERSTANDING_DOCUMENT.md`,
  `health-campaign-field-worker-app/DIGIT_FLOW_BUILDER_CONFIG_DOCUMENTATION.md`.

## Before running anything: check the toolchain

`command -v mvn yarn node java gh fvm; ls ~/.pub-cache/bin 2>/dev/null`.
Report what is missing and ask before installing anything (installs are
downloads). Don't silently substitute a different version.

## Flutter field worker app — `health-campaign-field-worker-app/`

Melos monorepo (`apps/health_campaign_field_worker_app` + `packages/*`).
Pinned to **Flutter 3.22.2 / Dart 3.4.3**. Use the `hcm-hack-verify` skill for
SDK setup, bootstrap, codegen, analyze and tests; `hcm-hack-build-apk` for
APKs; `hcm-hack-flow-config` for JSON flow changes.

## Java services — `health-campaign-services/{health-services,core-services}/*`

- Maven, Java 17, Spring Boot 3.2.x. Test: `mvn test` in the service folder.
- Only `core-services/egov-survey-services` has `mvnw`. If `mvn` is missing,
  offer either installing Maven or running in Docker:
  `docker run --rm -v "$PWD":/w -w /w maven:3.9-eclipse-temurin-17 mvn -q test`
  (pulls an image — ask first).
- Services depend on `health-services-common` / `health-services-models`
  SNAPSHOTs from `nexus-repo.egovernments.org`. If you change a model, build
  `health-campaign-services/health-services/libraries/` locally first (`mvn install`).
- Per-service `LOCALSETUP.md` explains Postgres/Kafka/Redis needs. Running a
  service locally needs those; unit tests usually don't.
- Kafka topics come from each service's `src/main/resources/application.properties`.
  In central-instance mode topics are tenant-prefixed.

## Node services

- `health-campaign-services/health-services/project-factory` (TypeScript,
  Node 20 per its `LOCALSETUP.md`): `yarn test` (jest), `yarn build` (tsc),
  `yarn dev`. If `yarn` is missing, `npx yarn <cmd>`. Read its `CLAUDE.md`
  first — strict type-safety rules.
- `health-campaign-services/health-services/boundary-management` (Node).

## React 19 micro-ui — `DIGIT-Frontend/health/micro-ui-react19/web`

- Modules: `packages/modules/{campaign-manager,health-dss,health-hrms,health-payments,pgr}`.
- `npm start` builds the module packages (if `dist/` is missing) then serves
  webpack on :3000, proxying API calls to `REACT_APP_PROXY_API` (default
  unified-dev). Env templates: `.env.example`, `.env.development`.
- Watch a single module while developing: `npm run dev:campaign` /
  `dev:dss` / `dev:pgr` / `dev:hrms` / `dev:payments`.
- No jest/test script exists in these modules.
- Core + workbench: `DIGIT-Frontend-core/micro-ui/web` (same script shape:
  `start`, `dev:core`, `dev:workbench`).
- Components: `DIGIT-UI-LIBRARIES/react/{ui-components,react-components,libraries,css,svg-components}`
  (+ `storybook/`).

## Deployment — `health-campaign-devops/`

`deploy-as-code/helm/{charts,environments,product-release-charts}`, Go
deployers in `deploy-as-code/{egov-deployer,infra-provisioner}`, Terraform/
Ansible in `infra-as-code/`. Don't apply anything to a cluster unless asked.

## How the hackathon dashboard sees your work

`hackathon/scripts/build_pulse_data.py` scans every branch and attributes a
commit by its GitHub author login (must be in `hackathon/teams.yml`). It
groups changed files into modules (`health-campaign-services/<a>/<b>`, the
segment after `modules/` in frontends). See `hcm-hack-commit`.
