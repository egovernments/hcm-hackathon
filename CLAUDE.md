# hcm-hackathon

Flat snapshot of six DIGIT Health Campaign Management (HCM) source trees, plus `hackathon/` (rules, teams, use cases) and `docs/` (activity dashboard). One git repo; the snapshot directories have no history of their own.

## How this differs from upstream

- Upstream `.git` directories were removed. There is no fork or submodule link: nothing can be pulled from or sent back to the `egovernments` repos. Root `README.md` shows a manual sparse-checkout + rsync recipe for refreshing a path.
- `health-campaign-devops/.gitmodules` names a `ci-as-code` submodule; that directory is not present.
- `health-campaign-devops/infra-as-code/terraform/dev/terraform.tfstate` is excluded on purpose (see `.gitignore`).
- `.github/` directories inside snapshot directories (`health-campaign-services`, `health-campaign-devops`, `health-campaign-field-worker-app`) are inert copies. Only the root `.github/workflows/` run: `pulse.yml`, `pulse-trigger.yml`, `integrated-campaign.yml`.

Provenance, as recorded in root `README.md`:

| Directory | Upstream repo | Branch | Commit | Included |
|---|---|---|---|---|
| `DIGIT-Frontend` | DIGIT-Frontend | `master` | 81cd3724930b | only `health/micro-ui`, `health/micro-ui-react19` |
| `DIGIT-Frontend-core` | DIGIT-Frontend | `develop` | 1cdd2903583a | only `micro-ui` |
| `DIGIT-UI-LIBRARIES` | DIGIT-UI-LIBRARIES | `develop` | 961a464b35bc | only `react` |
| `health-campaign-devops` | health-campaign-devops | `master` | 22866472b95c | full |
| `health-campaign-field-worker-app` | health-campaign-field-worker-app | `master` | c091b21626cc | full |
| `health-campaign-services` | health-campaign-services | `master` | 7176989a28ae | full |

## Repo map

| Directory | What it is | Stack |
|---|---|---|
| `health-campaign-services/` | Backend microservices | Java 17, Spring Boot 3.2.2, Maven; three Node/TypeScript (Express) services; one Python utility |
| `health-campaign-field-worker-app/` | Offline-first field worker app + its packages | Flutter/Dart (SDK `>=3.0.0`), melos, drift (SQLite), Isar, bloc |
| `DIGIT-Frontend/health/micro-ui-react19/` | HCM web modules, current tree | React 19, webpack 5, yarn workspaces |
| `DIGIT-Frontend/health/micro-ui/` | HCM web modules, legacy tree | React 17, react-scripts/webpack, yarn workspaces |
| `DIGIT-Frontend-core/micro-ui/` | `core` and `workbench` web modules | React 19 per `package.json` (its README says 17) |
| `DIGIT-UI-LIBRARIES/react/` | Shared UI packages: `ui-components`, `react-components`, `libraries`, `css`, `svg-components`, `storybook` | React 19, webpack, Storybook |
| `health-campaign-devops/` | Helm charts, environment values, Go deployer, Terraform | Helm, Go, Terraform |
| `hackathon/` | `README.md`, `teams.yml`, `usecases.yml`, `scripts/build_pulse_data.py` | YAML, Python |
| `integrated-campaign-app/` | Demo web app for integrated campaigns, with its own demo server | React, Vite, Node |
| `integrated-campaign-data/` | Synthetic campaigns, merge script, demo videos and privacy note for integrated campaigns | JSON, Node, Dart tests |
| `docs/` | Dashboard page (`index.html`) and generated `data.json` | Static HTML |

## Backend services (`health-campaign-services/`)

There is no root or aggregator `pom.xml`; each service builds on its own.

| Group | Services |
|---|---|
| `health-services/` (Java) | census-service, egov-notification-push, excel-ingestion, facility, health-notification-service, household, individual, plan-service, product, project, referralmanagement, resource-generator, stock, transformer, worker-registry |
| `health-services/` (Node/TS) | boundary-management, project-factory |
| `health-services/libraries/` | `health-services-common` (1.1.10-SNAPSHOT), `health-services-models` (1.0.38-SNAPSHOT), shared by the Java services |
| `core-services/` (Java) | beneficiary-idgen, dashboard-analytics (Java 8, Spring Boot 2.2.6), egov-hrms, egov-survey-services, inbox, pgr-services, service-request |
| `analytics/auth-proxy` | Node/Express proxy (`npm start`) |
| `utilities/airflow-trigger-service` | Python (`api/main.py`), has a `docker-compose.yml` |

Build and run a Java service (commands taken from `build/maven-java17/Dockerfile`; not executed here):

```bash
cd health-campaign-services/health-services/<service>
mvn -B package                 # tests live in src/test
java -jar target/*.jar
```

- Service poms resolve the two shared libraries and other eGov artifacts from `nexus-repo.egovernments.org` / `nexus-repo.digit.org`. To use local library changes, `mvn install` under `health-services/libraries/<lib>` first.
- Defaults are in each `src/main/resources/application.properties`: Postgres `localhost:5432/postgres`, Kafka `localhost:9092`, Redis `localhost`; some hosts (e.g. `egov.mdms.host`) point at a remote environment.
- Port: `server.port=8080` in most services. Exceptions: egov-notification-push and referralmanagement 8082, resource-generator 8083, beneficiary-idgen 8088, dashboard-analytics, egov-survey-services, pgr-services and service-request 8280, inbox 9011, egov-hrms 9999.
- Context path: `/<service directory name>` (`server.servlet.context-path`), except worker-registry, which is `/worker`.
- Migrations (Flyway): `src/main/resources/db/migration/main/` (egov-hrms also has `seed/`). `src/main/resources/db/Dockerfile` + `migrate.sh` build the separate `<service>-db` migration image. resource-generator, transformer, inbox and dashboard-analytics have no migration directory.
- Node services: `yarn dev` (ts-node-dev), `yarn build` (tsc); `yarn test` (jest) in project-factory only. Default port 8080, context path `/project-factory` and `/boundary-management` (`src/server/config/index.ts`). Migrations in `migration/main/`. Each has a `LOCALSETUP.md`.
- `build/build-config.yml` maps each service to its image name and Dockerfile (`build/maven` or `build/maven-java17`).
- Existing guides: `health-services/project-factory/CLAUDE.md`, `health-services/excel-ingestion/CLAUDE.md`.

## Field worker app (`health-campaign-field-worker-app/`)

- `apps/health_campaign_field_worker_app/`: the app (version 2.2.0). Source under `lib/` (`blocs`, `data`, `models`, `pages`, `router`, `widgets`, ...).
- `packages/`: attendance_management, dart_mappable_builder, digit_crud_bloc, digit_data_converter, digit_data_model, digit_dss, digit_face_verification, digit_firebase_services, digit_flow_builder, digit_forms_engine, digit_formula_parser, digit_location_tracker, digit_scanner, digit_showcase, survey_form, sync_service, transit_post.
- The root README also describes registration & delivery, inventory, referral reconciliation, closed household and complaints packages. They have no directory under `packages/`.
- The app's `pubspec.yaml` pins hosted versions of most local packages (only `digit_face_verification` is a path dependency). `melos.yaml` sets `usePubspecOverrides: true`, so `melos bootstrap` is what links the local copies.
- Code generation: `melos bootstrap` runs `melos generate` as a post hook; `melos run generate` runs `flutter packages run build_runner build --delete-conflicting-outputs` in every package that depends on `build_runner`. 158 generated files (`*.g.dart`, `*.freezed.dart`, `*.mapper.dart`, `*.gr.dart`) are committed; regenerate after changing models, blocs, routes or drift/Isar schemas.
- Other melos scripts: `melos run analyze`, `melos run test`, `melos run all-test`.
- The app reads `apps/health_campaign_field_worker_app/.env` (flutter_dotenv). The file is gitignored and not in the repo; the key names are listed in `.github/workflows/flutter-build-apk.yml`, which also pins Flutter 3.22.2 and Java 17.
- `mason_templates/` (`digit_entity`, `freezed_bloc`) with `tools/install_bricks.sh`. Existing guide: `packages/digit_flow_builder/CLAUDE.md`.
- Unverified: none of the melos or flutter commands were run; neither tool is installed on the machine where this file was written.

## Web UI

| Module | Path |
|---|---|
| campaign-manager, health-hrms, health-payments, health-dss, pgr | `DIGIT-Frontend/health/micro-ui-react19/web/packages/modules/<module>` (React 19) |
| the same five, older copies | `DIGIT-Frontend/health/micro-ui/web/micro-ui-internals/packages/modules/<module>` (React 17) |
| microplan, hcm-microplanning, workbench-hcm | legacy tree only: `DIGIT-Frontend/health/micro-ui/web/micro-ui-internals/packages/modules/` |
| core, workbench (boundary screens live inside workbench) | `DIGIT-Frontend-core/micro-ui/web/packages/modules/` |
| shared components | `DIGIT-UI-LIBRARIES/react/` |

- The React 19 tree consumes `core`, `workbench` and the UI libraries as published `@egovernments/*` npm versions, not from the sibling directories. Editing `DIGIT-Frontend-core` or `DIGIT-UI-LIBRARIES` does not change the HCM app unless you link or republish.
- React 19 tree, from `DIGIT-Frontend/health/micro-ui-react19/web`: `yarn install`, `yarn start` (runs `start-dev.js`; README gives `http://localhost:3000/workbench-ui`), `yarn build` (builds `packages/*` then webpack prod), `yarn dev:<css|campaign|pgr|hrms|payments|dss>` to watch one package. Copy `.env.example` to `.env` and set `REACT_APP_PROXY_URL` to a backend; `src/setupProxy.js` proxies API paths to it.
- `DIGIT-Frontend-core/micro-ui/web` has the same script names (`start`, `build`, `dev:core`, `dev:workbench`) and `.env.sample`.
- Legacy tree, from `DIGIT-Frontend/health/micro-ui/web/micro-ui-internals`: `yarn install`, `yarn start` (builds all packages, then runs them with the `example/` app). `example/` holds `.env-*` files per environment.
- `builds/` and the legacy `core/`, `console/`, `microplan/` folders hold per-product Dockerfiles and package manifests.
- Unverified: no install, start or build was run.

## How a backend service is wired

| Piece | Where | In this repo? |
|---|---|---|
| Service code, Flyway migrations | `health-campaign-services/<group>/<service>/` | Yes |
| Shared models and common clients | `health-services/libraries/` | Yes |
| API contract | `health-campaign-services/docs/health-api-specs/contracts/` (plus `registries/`); `swagger.yml` / `boundary-management-swagger.yaml` in the Node services; `excel-ingestion/excel-ingestion-swagger.yml` | Partial: no contract file found for census-service or plan-service |
| Persister config (Kafka topic to SQL) | `<service>/src/main/resources/*-persister.yml` (`config/` in egov-hrms, beneficiary-idgen) | Partial: in-service copies exist for 13 services. The `egov-persister` chart loads its files from a separate git repo that is not here |
| Indexer config (Kafka topic to Elasticsearch) | `<service>/src/main/resources/*indexer*.yml` | Partial: only facility, household, product, health-notification-service. The `egov-indexer` chart reads from `configs` / `health-campaign-config` checkouts that are not here |
| Helm chart | `health-campaign-devops/deploy-as-code/helm/charts/<group>/<service>/` | Partial: no same-named chart for census-service, plan-service, resource-generator, excel-ingestion, project-factory, boundary-management, worker-registry, health-notification-service, egov-notification-push, beneficiary-idgen |
| Environment values | `deploy-as-code/helm/environments/health-{dev,qa,demo}.yaml` | Yes; the `*-secrets.yaml` files hold environment secrets, do not copy their values elsewhere |

Write path, as seen in `project`: the service publishes to a topic set in `application.properties` (e.g. `save-project-staff-topic`), and `project-persister.yml` maps that topic to insert statements.

## Not in this repo

- Source for the core platform services the code calls: persister, indexer, MDMS (v1/v2), user, idgen, localization, filestore, workflow, access control, gateway, boundary-service, attendance. Charts exist for most of these (none for boundary-service), but no source.
- The persister/indexer configuration repo and the MDMS master data repo that the charts clone at deploy time. No master data or localization seed.
- A docker-compose for local infra. `LOCALSETUP.md` files link to `health-services/libraries/docker-compose.yml`, which does not exist here.
- Source for the field-app packages listed above as missing from `packages/`, and the app `.env`.
- `.env` values for the web UIs (backend URL, tenant, keys).
- `ci-as-code` and the Terraform state file.

## Git rules (from `hackathon/README.md`)

- `main` is protected: no force pushes, no deletion. Changes reach `main` only through a pull request; no approval is required, so the author can merge.
- Team work goes on `team/<slug>/...` branches, where `<slug>` is the team's `slug` in `hackathon/teams.yml`. These are unprotected and may be force-pushed.
- Claiming a use case and adding members' GitHub usernames is done by a PR editing the team's entry in `hackathon/teams.yml`; use case ids come from `hackathon/usecases.yml` (11 entries).
- The dashboard scans every branch and attributes commits by the GitHub usernames in `teams.yml`. `pulse.yml` rebuilds it on pushes to `main` and on a 5-minute cron, always from `main`.
- Local rebuild: `python3 hackathon/scripts/build_pulse_data.py` (needs `gh` and `pyyaml`; writes `docs/data.json`), then `python3 -m http.server -d docs 8000`.
- Do not hand-edit `docs/data.json`; it is generated.

## Search guidance

About 10,300 tracked files. Always scope searches to one top-level directory.

- The five HCM web modules exist twice (React 19 and legacy trees) with the same file names. Decide the tree first and scope to it.
- `health-campaign-devops/deploy-as-code/helm/charts/` has 169 charts, most for non-HCM products (`municipal-services`, `business-services`, `ukd-rainmaker-customization`, `ispirit`) and third-party CRDs. Scope to `charts/health-services`, `charts/core-services` or `environments/`.
- `health-campaign-devops/infra-as-code/terraform/` holds many unrelated environments.
- Exclude lockfiles: `yarn.lock`, `package-lock.json`, `pubspec.lock`.
- Exclude generated Dart: `*.g.dart`, `*.freezed.dart`, `*.mapper.dart`, `*.gr.dart` (`digit_data_model/.../sql_store.g.dart` is 2.5 MB).
- Large data files: `health-dss/src/components/AdvancedMapCharts/{gaza,national-map}.json` (about 4 MB each, in both trees), `microplan/src/components/boundaries.js`, `DIGIT-UI-LIBRARIES/react/ui-components/src/atoms/CustomSVG.js`, `apps/health_campaign_field_worker_app/lib/sampleJsonConfigs/`.
- Binary assets: `packages/digit_face_verification/assets/models/mobilefacenet.tflite` (13 MB), `assets/audio/*.wav`.
- `node_modules/`, `target/`, `.dart_tool/` are gitignored but appear after a build; exclude them.
- `health-campaign-services/docs/health-api-specs/contracts/archive/` holds old contract versions.
