# Backend context: `health-campaign-services/`

For coding agents. All paths are relative to `health-campaign-services/` unless stated. Facts come from reading the code; **(inferred)** marks deductions. Branch `the-daily-dozen`; it is a source snapshot plus the NBA commits (section 8).

## 1. Orientation
- DIGIT HCM backend. Mostly Java 17 / Spring Boot (Maven, one project per service, no root POM). Two Node/TypeScript services, two Python utilities.
- DIGIT core (user, MDMS, idgen, enc, workflow, localization, filestore, boundary, access control, **egov-persister**, **egov-indexer**) is **not in this repo**.
- Per README, persister/indexer/MDMS configs are maintained in the external `health-campaign-config` / `health-campaign-mdms` repos; Helm charts in `DIGIT-DevOps`. The YAMLs under `src/main/resources/` here may not be what is deployed (inferred).
- Listed in `build/build-config.yml` but **no source here**: `attendance`, `fhiradapter`, `fhir-supplychain-transformer`, `error-handler` (check the file for more).

## 2. Services

Context path = service name unless noted. Ports are defaults from `application.properties`.

### `health-services/`
| Dir | Does | Main APIs (under context path) | Port |
|---|---|---|---|
| `project` | Projects (campaign hierarchy), beneficiaries, staff, facility links, resources, tasks (deliveries), user actions, location capture | `/v1/*`, `/v2/_search`, `/{beneficiary,staff,facility,task,resource}/v1/*`, `/user-action/v1/*`, `/user-location/v1/*` | 8080 |
| `individual` | Person registry, optional user creation | `/v1/_create,_search,_update,_delete`, `/v1/bulk/*` | 8080 |
| `household` | Households and members | `/v1/*`, `/member/v1/*` | 8080 |
| `facility` | Facility/warehouse registry | `/v1/*`, `/v1/bulk/*` | 8080 |
| `product` | Products and variants | `/v1/*`, `/variant/v1/*` | 8080 |
| `stock` | Stock transactions and reconciliation | `/v1/*`, `/reconciliation/v1/*` | 8080 |
| `referralmanagement` | Referrals, HF referrals, side effects, beneficiary downsync | `/v1/*`, `/hf-referral/v1/*`, `/side-effect/v1/*`, `/beneficiary-downsync/v1/_get`, `/downsync/v1/_generate` | 8082 |
| `plan-service` | Microplans, plan configs, facility/employee assignment | `/plan/*`, `/config/*`, `/plan/facility/*`, `/employee/*` | 8080 |
| `census-service` | Population census records per boundary | `/_create,_search,_update`, `/bulk/_update` | 8080 |
| `resource-generator` | Consumes plan-config/census events, computes plan resource estimates from uploaded files | `/drafts`, `/config/_test` | 8083 |
| `excel-ingestion` | Generates campaign Excel templates, validates/processes uploads. Has its own `CLAUDE.md` (constructor injection, constants, simplicity) | `/v1/data/{generate/_init,generate/_search,process/_validation,process/_create,process/_search,sheet/_search,sheet/_delete}` | 8080 |
| `transformer` | Kafka only: enriches service events and republishes to index topics. No REST controllers, no DB migrations | none | 8080 |
| `health-notification-service` | Schedules/sends SMS and push notifications from task/stock/referral events | `/notification/v1/_cache/refresh`, `/test/v1/stock/_notify` | 8080 |
| `egov-notification-push` | Device tokens and push sending | `/device-token/v1/*`, `/push/v1/_send` | 8082 |
| `worker-registry` (context `/worker`) | Worker records linked to individuals | `/v1/bulk/_create,_update`, `/v1/_search`, `/v1/individual/bulk/_create` | 8080 |
| `project-factory` (Node/TS) | Campaign manager: campaign create/update, bulk facility/user/boundary/target setup. Has its own `CLAUDE.md` | `/v1/project-type/{create,update,search,status,cancel-campaign,add-resources,fetch-from-microplan}`, `/v1/data/*`, `/v2/data/{_generate,_process}`, `/v1/resource-details/*`, `/v1/crypto/_bulkDecrypt` | `APP_PORT` 8080 |
| `boundary-management` (Node/TS) | Boundary sheet generate/process | `/v1/{_generate,_process,_generate-search,_process-search}` | `APP_PORT` 8080 |
| `libraries/health-services-models` | Shared request/response POJOs | jar | - |
| `libraries/health-services-common` | Shared `Producer`, `GenericRepository`, idgen/MDMS/user clients, validators | jar | - |

### `core-services/`
| Dir | Does | Main APIs | Port |
|---|---|---|---|
| `beneficiary-idgen` | Pre-generated beneficiary ID pool, dispatch to devices (Redis/Redisson) | `/id/...`, `id_pool/_update` (see `IdGenerationController`) | 8088 |
| `egov-hrms` | Employees | `/employees/_create,_update,_search,_count` | 9999 |
| `pgr-services` | Complaints with workflow | `/v2/request/_create,_search,_update,_count,_plainsearch`, `/mock/*` | 8280 |
| `service-request` | Generic checklists (service definitions and responses) | `/service/definition/v1/*`, `/service/v1/*` | 8280 |
| `egov-survey-services` | Surveys | `/egov-ss/survey/*` | 8280 |
| `inbox` | Aggregated workflow inbox over ES/searchers (Java only, no DB migrations) | `/v1/_search`, `/v1/{dss,elastic}/_search`, `/v2/_search`, `/v2/_getFields` | 9011 |
| `dashboard-analytics` (**Java 8**) | Chart/dashboard queries on Elasticsearch | `/dashboard/getChartV2`, `getChartV3`, `getDashboardConfig/{id}` | 8280 |

### Other
| Path | Stack | Does |
|---|---|---|
| `analytics/auth-proxy` | Node/Express (`server.js`) | Auth proxy in front of Kibana; env in `EnvironmentVariables.js` |
| `utilities/airflow-trigger-service` | Python/FastAPI (`api/main.py`), schema in `api/migrate.py` (`REPORTS_METADATA`, `REPORTS_SCHEMA`) | Lists/triggers DAGs via Airflow 3 REST v2; report metadata/status. Routes `/airflow-trigger-api/api/{dags,dags/trigger,dags/{id}/runs...,reports-metadata,report-status,reports-in-progress,reports-check-existing}`, `/health`. Its `docker-compose.yml` also references a `ui/` dir that is not present |
| `utilities/airflow-dags` | Python/Airflow 3 | NBA (section 8) and the HCM analytics pipeline `dags/hcm_analytics` + `hcm_analytics_deploy/` (section 11). The `hcm_dynamic_campaigns` DAG named in the trigger service is not here |
| `utilities/superset-dashboards` | Superset export (YAML) + Python builders | AZT supervisor end-of-day dashboard on the analytics pipeline (section 11) |
| `build/` | | CI image config (`build-config.yml`), Dockerfiles `maven/` (Java 8), `maven-java17/` |
| `docs/health-api-specs/` | OpenAPI, ER and sequence diagrams | Contracts in `contracts/` |
| `.github/workflows/`, `Jenkinsfile` | CI | build, CodeQL, Trivy, library/project-factory publish |

## 3. Code layout
- Java: `<svc>/src/main/java/org/egov/<name>/` with `web/controllers`, `web/models`, `service`, `service/enrichment`, `validator`, `repository` (+`querybuilder`, `rowmapper`), `consumer`, `config`. `dashboard-analytics` uses `com/tarento/analytics`. Config: `src/main/resources/application.properties`.
- Some request/response models live in `libraries/health-services-models` (`org/egov/common/models/`), not in the service.
- project-factory: `src/server/{index.ts,app.ts}`, `controllers/`, `service/`, `api/` (outbound calls), `utils/`, `validators/`, `kafka/{Listener,Producer}.ts`, `config/index.ts` (all env vars, hosts, topics), `generateFlowClasses/`, `processFlowClasses/`, `config/{processTemplateConfigs,generationtTemplateConfigs,transformConfigs}.ts`.
- boundary-management: same shape under `src/server/`, with `services/`.

## 4. Kafka, persister, indexer

Typical Java write path:
`controller -> validate/enrich -> (bulk: push to *-bulk-* consumer topic -> @KafkaListener) -> GenericRepository.save -> Redis cache + Kafka save-*/update-*/delete-* -> egov-persister -> Postgres`
and in parallel `save-* -> transformer / egov-indexer -> Elasticsearch -> dashboards` (indexer leg inferred from topic names and indexer YAMLs).

So most registry services **do not INSERT directly**: a new column needs a Flyway migration **and** a persister YAML change **and** the row mapper/query builder.

| Service | Output (persist) topics | Consumes | Persister / indexer YAML in `src/main/resources/` |
|---|---|---|---|
| project | `save-project`, `update-project`, `{save,update,delete}-project-{staff,facility,beneficiary,task,resource}[-bulk]-topic`, user-action, location-capture | own `*-consumer-bulk-*-topic` | `project-persister.yml` |
| individual | `{save,update,delete}-individual-topic`, `update-user-id-topic` | `individual-consumer-bulk-*` | `individual-persister.yml` |
| household | `{save,update,delete}-household[-member]-topic` | `household[-member]-consumer-bulk-*` | `household-persister.yml`, `household-indexer.yml` |
| facility | `{save,update,delete}-facility-topic` | `*-facility-bulk-topic` | `facility-persister.yml`, `facility-indexer.yml` |
| product | `{save,update}-product[-variant]-topic` | `product-consumer-topic` | `product-persister.yml`, `product-indexer.yml` |
| stock | `{save,update,delete}-stock[-reconciliation]-topic` | `*-stock*-bulk-topic` | `stock-persister.yml` |
| referralmanagement | `*-side-effect*`, `*-referral*`, `*-hfreferral*` | own bulk topics | `referral-management-persister.yml` |
| service-request | `{save,update}-service[-definition]` | | `service-request-persister.yml` |
| pgr-services | `save-pgr-request`, `update-pgr-request`, `save-wf-transitions*` | tenant-pattern topics | `pgr-services-persister.yml` |
| egov-hrms | `save-hrms-employee`, `update-hrms-employee` | update, email topics | `config/hrms-employee-persister.yml`, `config/hrm-employee-update-persister.yml` |
| beneficiary-idgen | `save-in-id-pool`, `update-id-pool-status`, `save-dispatch-id-log` | `id-gen-consumer-bulk-*` | `config/id-pool*-persister.yml` |
| egov-notification-push | device-token topics, dead letter | `egov.core.notification.push` (tenant pattern) | `egov-notification-push-persister.yml` |
| health-notification-service | scheduled-notification topics, `egov.core.notification.{sms,push}` | task/stock/hfreferral save topics (tenant pattern) | `health-notification-persister.yml`, `indexer-health-notification.yml` |

Cross-service pipelines:
| Flow | Topics |
|---|---|
| transformer | in: `save-project`, `update-project`, `{save,update}-{project-task,project-staff,facility,stock}-topic`, `save-service`; out: `transformer-producer-*-index-v1-topic` |
| microplanning | plan-service emits `resource-microplan-create-topic`, `resource-plan-config-update-topic`, `plan-config-{create,update}-topic`; consumes `resource-microplan-create-topic`, `project-factory-save-plan-facility`. resource-generator consumes plan-config topics. census-service consumes `resource-census-create-topic`, `update-plan-facility` |
| campaign setup | excel-ingestion emits `hcm-processing-result`, consumed by project-factory. project-factory internal batches: `hcm-{facility,user}-create-batch`, `hcm-mapping-batch`, `hcm-campaign-mark-failed`; persistence via `save/update-project-campaign-details`, `*-resource-details`, `*-sheet-data`, `*-mapping-data`, `*-process-data` |
| boundary-management | `{create,update}-{processed,generated}-boundary-management` |

- Central-instance mode: topics get a tenant prefix (`kafka.tenant.id.pattern`; `stripTopicPrefix` in `Listener.ts`); tables are schema-qualified per tenant.
- project-factory and boundary-management persister configs are not in this repo.

## 5. DB migrations
| Where | Notes |
|---|---|
| Java: `<svc>/src/main/resources/db/migration/main/V<yyyymmddhhmmss>__<desc>.sql` | Flyway; `db/{Dockerfile,migrate.sh}` builds a `*-db` image; `baselineOnMigrate`, `outOfOrder` on |
| Node: `<svc>/migration/main/` + `migration/{Dockerfile,migrate.sh}` | project-factory (tables `eg_cm_*`, also `migration/consolidated/final_schema.sql`), boundary-management |
| None | transformer, resource-generator, inbox, dashboard-analytics |
| NBA | **not Flyway**: `utilities/airflow-dags/dags/supervisor_nba/sql/schema.sql`, applied idempotently on every run by `ensure_schema()` |

Always add a new version file; never edit an applied one. Some versions are future-dated (up to 2027), so check the latest file before naming a new one.

## 6. Service-to-service calls
Synchronous REST with a DIGIT `RequestInfo` body; hosts from `egov.*.host` properties (Node: `config.host.*`). Async via Kafka (section 4).

| Caller | Calls (besides MDMS / idgen / user) |
|---|---|
| project | household, individual, facility, product, boundary, location |
| individual | beneficiary-idgen, enc, localization, boundary |
| household | individual, boundary |
| stock | product, facility, project (facility) |
| referralmanagement | project, household, individual, facility, service-request, enc |
| facility | boundary |
| worker-registry | individual, enc |
| transformer | project, facility, service-request, boundary, location |
| health-notification-service | household, individual, project, stock, facility, enc, localization, push |
| plan-service | census, facility, project-factory, boundary, workflow |
| census-service | plan-service, boundary, workflow |
| resource-generator | plan-service, project-factory, census, filestore, boundary, localization |
| excel-ingestion | boundary, filestore, localization, project-factory, individual, hrms, attendance, facility, worker-registry |
| project-factory | project, facility, product, hrms, individual, attendance, boundary, filestore, localization, excel-ingestion, plan, census, service-request, worker-registry, redis |
| pgr-services | hrms, workflow, localization, url-shortener |

## 7. Build, run, test
```bash
# Libraries first if their SNAPSHOT versions don't resolve from the eGov Nexus (inferred)
cd health-services/libraries/health-services-models && mvn clean install
cd ../health-services-common && mvn clean install
# Any Java service
cd health-services/<svc> && mvn clean install   # tests included
mvn spring-boot:run                             # needs Postgres, Kafka, Redis (where used), core services or port-forwards
mvn test -Dtest=ClassName
# Node
cd health-services/project-factory && yarn install && yarn dev && yarn build && yarn test   # jest, src/server/__tests__
cd health-services/boundary-management && yarn install && yarn dev                          # no test script
# Python trigger service
cd utilities/airflow-trigger-service && docker compose up api    # needs an Airflow; tests in api/test_main.py
# Docker image, from repo root
docker build -f build/maven-java17/Dockerfile --build-arg WORK_DIR=health-services/<svc> .
```
Per-service `LOCALSETUP.md` / `README.md` / `CHANGELOG.md` exist for most services. Good test coverage: excel-ingestion, project, individual, household, project-factory. Little or none: transformer, census, boundary-management, NBA. Nothing was built or run while writing this doc.

## 8. Supervisor Next Best Action (NBA), added on `the-daily-dozen`

Daily job that flags boundaries (health facility and above) needing supervisor action, with evidence and an agreed action. All under `utilities/airflow-dags/`. No REST API and no UI in this repo.

| File | Role |
|---|---|
| `dags/supervisor_nba_daily.py` | DAG `supervisor_nba_daily`, cron `30 11 * * *` UTC (17:00 IST). Params `tenant_id` (default `ko`), `campaign_day` (YYYY-MM-DD) |
| `dags/supervisor_nba/engine.py` | All logic: `resolve_run, load_rules, load_boundary_types, extract, evaluate, store / publish, wait_persisted, mark_ready, mark_failed` |
| `dags/supervisor_nba/advisor.py` | Optional Claude wording of one message per boundary code (`ai_message`, `ai_model`) |
| `dags/supervisor_nba/campaign.yaml` | Per-tenant campaign, cycle start dates, meeting time, `replay_day` |
| `dags/supervisor_nba/sql/schema.sql` | Tables `supervisor_recommendation`, `nba_run_log` |
| `dags/supervisor_nba/requirements.txt` | clickhouse-connect, pyyaml, confluent-kafka, requests, psycopg2-binary, anthropic |
| `persister/supervisor-nba-persister.yml` | egov-persister mapping for `save-supervisor-recommendation` |

Data flow:
```
resolve_run (campaign.yaml; nba_run_log=RUNNING)
 ├─ load_rules_mdms       MDMS v2 schema HCM-SUPERVISOR-NBA.rules (tenant kb)
 ├─ load_boundary_levels  ClickHouse hierarchy_type -> boundary-service level names
 └─ extract_clickhouse    ClickHouse db `analytics` (read-only), rows at base level
        -> evaluate_rules (+ yesterday's flags read from Postgres)
        -> [word_with_claude, if NBA_CLAUDE=on]
        -> NBA_SINK=postgres: store_recommendations (DELETE + INSERT)
           NBA_SINK=kafka:    publish_kafka -> topic -> egov-persister -> Postgres
        -> mark_ready (waits for persisted row count in kafka mode)
```
Rules (MDMS records, none in code):
- Required: `ruleId, version, campaignNumber ('*' = default), enabled, severity (CRITICAL|HIGH|MEDIUM|LOW), level, metric, operator (== >= > <=), threshold, evidenceTemplate, action`.
- Metrics: `carre_code, carre_name, target, visits_today, kids_today, kids_to_date, refused_today, refused_to_date, coverage_pct, plan_pct, coverage_gap_pts, cycle_day`; roll-ups `units_l<k>, flagged_l<k>, flagged_l<k>_pct, again_l<k>` for a level k below the rule's level.
- Base level = deepest level of any enabled rule. Levels run bottom-up so parents can count flagged children. Max 9 (`level_one_code`..`level_nine_code`).
- Reruns replace rows per `(tenant, campaign, day, ruleId, version)`; other versions are kept. `boundary_path` like `/A/B/C/` supports drill-down with `LIKE '%/<code>/%'`.

Env (names only): `CH_HOST, CH_PORT, CH_SECURE, CH_DATABASE, CH_USER, CH_PASSWORD, NBA_PG_DSN, HCM_URL, BOUNDARY_URL, HCM_AUTH_TOKEN, MDMS_TENANT, MDMS_RULES_SCHEMA, NBA_SINK (postgres|kafka), KAFKA_BOOTSTRAP, NBA_KAFKA_TOPIC, NBA_SQL_DIR, NBA_CLAUDE (off), NBA_CLAUDE_TENANTS (lt), NBA_CLAUDE_MODEL, ANTHROPIC_API_KEY`. `NBA_SINK` and `NBA_CLAUDE` are read at DAG parse time.

Gotchas:
- **Pipeline is incomplete as committed**: `engine.extract` reads `sql/extract_carre_day.sql` and `sql/boundary_names.sql`; neither is in git (any branch), so extraction fails unless they are supplied via `NBA_SQL_DIR` (which must then also hold `schema.sql`). `localdata/generate.py`, referenced by `campaign.yaml`, is missing too.
- The extract SQL must return the `EXTRACT_COLUMNS` plus `l1_code..l{base-1}_code`; it gets params `tenant, campaign, day, cycle` and placeholders `{base_col} {base_level} {ancestor_cols}`; names query gets `codes` and returns `(code, name)` pairs (read from `extract()`).
- The MDMS rule schema and records are not in the repo.
- The persister YAML must be added to egov-persister's config path by hand, and tables must exist first (`resolve_run` creates them).
- A new output column means: `schema.sql`, the INSERT in `store()`, **and** the persister YAML (positional `?` order).
- Claude step is blocked unless the tenant is in `NBA_CLAUDE_TENANTS`; keep real tenant data out unless someone explicitly decides otherwise.
- With `replay_day` set, scheduled runs replay that day, not today. Remove for a live campaign.

## 9. Where to change X
| Change | Where |
|---|---|
| Registry API behaviour | `health-services/<svc>/.../web/controllers` -> `service` -> `validator` / `service/enrichment` |
| Request/response field | `libraries/health-services-models` (or service `web/models`), bump library version and service POM; `docs/health-api-specs/contracts` |
| New persisted column | Flyway file + `*-persister.yml` (and external config repo) + rowmapper/querybuilder |
| Search filter | `repository/querybuilder` or the search model |
| Fields in ES / dashboards | `transformer/.../service/*TransformationService.java`, `*-indexer.yml`; charts in `core-services/dashboard-analytics` |
| Campaign create/update logic | `project-factory/src/server/service/campaignManageService.ts`, `utils/campaignUtils.ts`, `validators/campaignValidators.ts` |
| Excel template / upload validation | `excel-ingestion/.../generator`, `processor`; also `project-factory/src/server/{generate,process}FlowClasses` |
| Topic name / host / env var | Java `application.properties`; Node `src/server/config/index.ts` |
| Notifications | `health-notification-service`, `egov-notification-push` |
| Airflow trigger/report API | `utilities/airflow-trigger-service/api/main.py`, `migrate.py` |
| NBA rule or threshold | MDMS record (bump `version`); no code change |
| NBA new metric | `engine.py` (`EXTRACT_COLUMNS`/`DERIVED`, `add_derived`, `level_units`) + extract SQL |
| NBA campaign/dates | `supervisor_nba/campaign.yaml` |
| NBA message wording | `advisor.py` `SYSTEM` |
| New service image | `build/build-config.yml` |
| Which Postgres rows reach bronze (no Kafka) | `utilities/airflow-dags/dags/hcm_analytics/pg_to_bronze.py` `PLAN` + Airflow Variables `pg_*` |
| Silver entity logic | Upstream `airflow-godeep` (`sql_based_dags/`), fetched by `hcm_analytics_deploy/build.sh` at a pinned commit; our changes only in `hcm_analytics_deploy/hcm_analytics.patch` |
| ClickHouse tables (empty-ClickHouse rebuild) | Upstream DDL pinned in `hcm_analytics_deploy/build.sh`; ours in `hcm_analytics_deploy/ddl/` |
| Tests | `utilities/airflow-dags/tests/test_pg_to_bronze_*.py` (run by team CI), `superset-dashboards/azt_supervisor_eod/tests/` |
| AZT supervisor dashboard metric or chart | `utilities/superset-dashboards/azt_supervisor_eod/sql/` (+ `deploy_marts.py --write`), `build_dashboard.py` |

## 10. Risks to keep in mind
| Risk | Where |
|---|---|
| NBA SQL files missing (section 8) | `supervisor_nba/engine.py` |
| Silver defaults `hierarchy_type` to `'ADMIN'` when a project has none (differs from `airflow-godeep`) | `hcm_analytics_deploy/hcm_analytics.patch` |
| Builds fetch upstream files from GitHub; a new upstream SHA must still take the patch | `hcm_analytics_deploy/build.sh --stage-only` |
| Superset import does not restore roles, RLS, users or map layer links; run `build_dashboard.py` | `utilities/superset-dashboards/azt_supervisor_eod/README.md` |

## 11. HCM analytics pipeline and AZT supervisor dashboard, added on `the-daily-dozen-pipeline`

ClickHouse pipeline bronze (`analytics.stg_*`) -> silver (`*_entity`) -> gold (marts) -> Superset. It runs on the
team's own sandbox stack, not through `health-campaign-devops`. Each folder has a README with details.

| Path | Role |
|---|---|
| `utilities/airflow-dags/dags/hcm_analytics/` | Our files only, in the `airflow-godeep` layout; the upstream silver/gold DAGs are fetched at build time. `pg_to_bronze.py`: hourly; ClickHouse reads Postgres through named collection `pg_hcm`, then triggers `bronze_to_silver_task_orchestrator` -> `silver_to_gold_mart_refresh`. Upstream Kafka DAGs (`raw_event_*`) not included |
| `utilities/airflow-dags/hcm_analytics_deploy/` | One Airflow 3.0.6 container. `build.sh` fetches upstream DAGs + DDL at pinned commits, applies `hcm_analytics.patch`, adds our files into git-ignored `stage/`, fills `Dockerfile.template` from a git-ignored `secrets.env` |
| `utilities/superset-dashboards/azt_supervisor_eod/` | Superset export `bundle/`; `deploy_marts.py` + `sql/` for the `su_azt_*` marts; `build_dashboard.py` builds dashboard, roles, RLS and users; `check_dashboard.py` checks RLS |

- Load rules: every project of the tenant; other tables through their parent. A table is re-read only when its
  `pg_stat_user_tables` counters change. New campaigns bring activity only from `pg_reload_from` on.
- Dashboard personas: role `AZT Campaign Manager` (all facilities), `AZT HF Supervisor` (own facility via
  `analytics.su_azt_user_facility`). Needs Superset flags `ENABLE_TEMPLATE_PROCESSING` and `DASHBOARD_RBAC`.
