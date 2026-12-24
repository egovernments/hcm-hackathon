# Backend context: `health-campaign-services/`

For coding agents. All paths are relative to `health-campaign-services/` unless stated. Facts come from reading the code; **(inferred)** marks deductions. Branch `the-daily-dozen`; it is a source snapshot plus the NBA commits (section 8).

## 1. Orientation
- DIGIT HCM backend. Mostly Java 17 / Spring Boot (Maven, one project per service, no root POM). Two Node/TypeScript services, two Python utilities, plus the Python `insights-engine/` (section 8).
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
| `insights-engine` | Python (package `engine`) | The Supervisor NBA engine: ruleset to ClickHouse query to insights (section 8) |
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
| NBA | **not Flyway**: `recommendation-engine/engine/postgres_tables.sql` (`CREATE ... IF NOT EXISTS`, schema `nba`), applied by its app service or job when it starts |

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
Per-service `LOCALSETUP.md` / `README.md` / `CHANGELOG.md` exist for most services. Good test coverage: excel-ingestion, project, individual, household, project-factory. Little or none: transformer, census, boundary-management, the NBA DAG. `insights-engine/tests/test_engine.py` exists (needs a throwaway ClickHouse). Nothing was built or run while writing this doc.

## 8. Supervisor Next Best Action (NBA), added on `the-daily-dozen`

Daily job that checks every campaign's rules per boundary (or per team) and saves each check with evidence and an action; the checks that fire are the insights. The engine is `insights-engine/`; the DAG and its store are under `utilities/airflow-dags/`. Results go into the `nba` tables of `recommendation-engine/`, whose app service and Superset views show them.

| File | Role |
|---|---|
| `insights-engine/engine/ruleset.py` | Loads a ruleset from a file or MDMS v2 (schema in `MDMS_SCHEMA_CODE`, one record per campaign, else the `DEFAULT` record; in the shared `HCM.NBA_RULES` these are `INSIGHTS.<campaign number>` and `INSIGHTS.DEFAULT`; tenant: `MDMS_TENANT_ID`, else the campaign's own) and validates each rule |
| `insights-engine/engine/sqlgen.py` | Turns a rule into a ClickHouse query from `metrics/<subject>/<METRIC>.sql`; values are bound parameters; some metrics are blocked |
| `insights-engine/engine/clickhouse.py` | Runs a query over the ClickHouse HTTP interface; outlines and team areas go along as temporary tables, too large for the address |
| `insights-engine/engine/evaluate.py` | Turns query rows into insights: evidence, action, days flagged, cleared |
| `insights-engine/engine/run.py` | The daily run: one rule at a time, a failing rule does not stop the others; run status SUCCESS, PARTIAL or FAILED |
| `insights-engine/engine/campaign.py` | Campaign file: tenant, number, start date, total days, time zone, meeting time, boundaries, teams |
| `utilities/airflow-dags/dags/supervisor_next_best_action_daily.py` | DAG `supervisor_next_best_action_daily`, hourly (`0 * * * *` UTC); each campaign runs in the two hours before its own meetingTime, in its own time zone (default UTC). Params `campaign_number`, `day` |
| `utilities/airflow-dags/dags/supervisor_next_best_action/db_store.py` | The engine's store for the DAG: groups the checks into one card per facility and rule, and inserts into `nba.run`, `nba.signal`, `nba.facility_day` and `nba.recommendation`. `name_teams` gives each encrypted login its `TM-` code, the one Superset shows. `find_areas` covers every facility when the campaign file has `"boundaries": []`: areas from targets and visits, a team's area from most of its visits |
| `utilities/airflow-dags/dags/supervisor_next_best_action/nba_reads.py` | The DAG's reads of the same tables: is the day saved, what fired on the last two days, the rule as last used |

DAG, mapped per campaign:
```
discover_campaigns -> check_rules -> run_engine (pool ch_analytics) -> run_summary
```
- `discover_campaigns`: reads the campaign JSON files in `NBA_CAMPAIGNS_DIR`; a campaign is live when the day (in its own time zone) is inside its start date and total days, it has a `campaignType`, and the day is not saved yet (a run in `nba.run` that did not fail). A manual run of a saved day is refused.
- `check_rules`: loads the ruleset from MDMS and builds every rule's query without running it.
- `run_engine`: the engine's `run` with `DbStore`; one ClickHouse query per rule. Everything is inserted in one transaction, insert-only. A run in which every rule failed leaves only its `nba.run` row, and the next hour tries again. Saving a day twice is a database error (key of `nba.facility_day`).
- `run_summary`: runs even if a campaign failed, then fails itself if any live campaign has no list.
- `run_id` is new for every try, so a failed try keeps its own row.
- `nba.recommendation`: one card per health facility and rule; `children` is filled for R03, R04, R08; `evidence` is an object with `group` and each carré's own value (the other engine saves a list). `level_two_code`..`level_five_code` are cut from the facility code.
- `nba.facility_day`: every facility of the campaign, also without a problem; `facts` and `sheet` are empty. `checked` leaves out a rule when an earlier problem is not known to be solved, so `nba.action_list` does not call it solved.
- `nba.run.rules`: `rules` (each rule's `params` also holds its condition and preconditions, because `nba.action_list` compares `params`), `results` (OK, DISABLED, BLOCKED, FAILED and why) and `placement`. `error` lists the failures. `meeting_at` is for the share of days ready in time; no query for that number yet.

Rules (MDMS records, `insights-engine/mdms/ruleset-schema.json`; default records in `mdms/default-ruleset.json`):
- Fields: `ruleId, version, isActive, severity (CRITICAL|HIGH|MEDIUM|LOW), group, subject (BOUNDARY|TEAM), condition {metric, operator (EQ|GT|GTE|LT|LTE), threshold, unit}, params, preconditions, title, evidence {summary, unitLabel, thresholdLabel, context}, action`.
- Metrics are SQL files: `insights-engine/metrics/boundary/*.sql`, `metrics/team/*.sql`. A new metric is a new `.sql` file returning `boundary_code` and `value` (and `team_login` for TEAM rules).
- A rule with a mistake fails alone (the run ends PARTIAL). A repeated `ruleId`, or a rule changed without a new `version`, is rejected.
- Rules in one `group` that fire for the same places become one card in the app (`recommendation-engine/engine/brief.py`). Each is its own row in the table and in Superset.

Env (names only): `NBA_ENGINE_PATH, NBA_CAMPAIGNS_DIR, CLICKHOUSE_URL, CLICKHOUSE_USER, CLICKHOUSE_PASSWORD, CLICKHOUSE_DATABASE, INSIGHTS_DB_HOST, INSIGHTS_DB_PORT, INSIGHTS_DB_NAME, INSIGHTS_DB_USER, INSIGHTS_DB_PASSWORD (or one INSIGHTS_DATABASE_URL), MDMS_SEARCH_URL, MDMS_SCHEMA_CODE, MDMS_AUTH_TOKEN`. Optional: `MDMS_TENANT_ID, NBA_SCHEDULE, NBA_LEAD_MINUTES, NBA_DEFAULT_TIMEZONE`. Pool `ch_analytics` (4 ClickHouse queries at a time for the team) is made once in Airflow.

Gotchas:
- The DAG needs no Kafka or egov-persister. The `nba` tables must exist first, in the same database that the app service uses (`NBA_PG`).
- A new card column means: `postgres_tables.sql` (with an `ALTER TABLE`), `output_rows` in `recommendation-engine/engine/store.py`, and `_card` in `db_store.py`.
- R02 and R07 are drafts (their `microplan_*` tables are assumed) and are blocked in `sqlgen.py`. Table and column names in the metric SQL come from a mock, not the real database (per the engine README); run `python -m engine check` first.
- The engine README lists as not built: campaign/team data from HCM (read from a JSON file) and push notification.
- The DAG imports `airflow.sdk` (Airflow 3).
- One engine per campaign: `recommendation-engine`'s own job (`engine.run`) deletes and replaces the day's rows of its campaign. The DAG skips a day that either engine has saved.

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
| NBA rule or threshold | MDMS record `HCM-INSIGHTS.Ruleset` (bump `version`); no code change |
| NBA new metric | New `.sql` in `insights-engine/metrics/<subject>/` |
| NBA campaign/dates | Campaign JSON file in `NBA_CAMPAIGNS_DIR` (example: `insights-engine/examples/campaign.json`) |
| NBA message wording | The rule's `title`, `evidence`, `action` text in the ruleset |
| New service image | `build/build-config.yml` |
| Which Postgres rows reach bronze (no Kafka) | `utilities/airflow-dags/dags/hcm_analytics/pg_to_bronze.py` `PLAN` + Airflow Variables `pg_*` |
| Silver entity logic | Upstream `airflow-godeep` (`sql_based_dags/`), fetched by `hcm_analytics_deploy/build.sh` at a pinned commit; our changes only in `hcm_analytics_deploy/hcm_analytics.patch` |
| ClickHouse tables (empty-ClickHouse rebuild) | Upstream DDL pinned in `hcm_analytics_deploy/build.sh`; ours in `hcm_analytics_deploy/ddl/` |
| Tests | `utilities/airflow-dags/tests/test_pg_to_bronze_*.py`, `test_nba_to_bronze.py` (run by team CI), `superset-dashboards/azt_supervisor_eod/tests/` |
| AZT supervisor dashboard metric or chart | `utilities/superset-dashboards/azt_supervisor_eod/sql/` (+ `deploy_marts.py --write`), `build_dashboard.py`; next-best-action tables: `nba_sql/` (Superset virtual datasets, added by hand) |

## 10. Risks to keep in mind
| Risk | Where |
|---|---|
| NBA metric SQL uses assumed table and column names (section 8) | `insights-engine/metrics/` |
| Silver defaults `hierarchy_type` to `'ADMIN'` when a project has none (differs from `airflow-godeep`) | `hcm_analytics_deploy/hcm_analytics.patch` |
| Builds fetch upstream files from GitHub; a new upstream SHA must still take the patch | `hcm_analytics_deploy/build.sh --stage-only` |
| A shared ClickHouse rejects `max_execution_time` above its cap (300 s on the organisers' one), so silver asks for 300 s, not 900 | `CLICKHOUSE_INSERT_SETTINGS` in `hcm_analytics_deploy/hcm_analytics.patch` |
| Superset import does not restore roles, RLS, users or map layer links; run `build_dashboard.py` | `utilities/superset-dashboards/azt_supervisor_eod/README.md` |

## 11. HCM analytics pipeline and AZT supervisor dashboard, added on `the-daily-dozen-pipeline`

ClickHouse pipeline bronze (`analytics.stg_*`) -> silver (`*_entity`) -> gold (marts) -> Superset. It runs on the
team's own sandbox stack, not through `health-campaign-devops`. Each folder has a README with details.

| Path | Role |
|---|---|
| `utilities/airflow-dags/dags/hcm_analytics/` | Our files only, in the `airflow-godeep` layout; the upstream silver/gold DAGs are fetched at build time. `pg_to_bronze.py`: hourly unless Variable `pg_to_bronze_schedule` says otherwise; ClickHouse reads Postgres through named collection `pg_hcm`, then triggers `bronze_to_silver_task_orchestrator` -> `silver_to_gold_mart_refresh`. Upstream Kafka DAGs (`raw_event_*`) not included. `nba_to_bronze.py`: copies the next-best-action tables in `NBA_TABLES` (default `recommendation,decision,run`; `stg_nba_run` gives the rule-feedback chart the rules of the latest run) from the team's Postgres into ClickHouse `stg_nba_<name>`, whole table each run, swapped in at once (schedule: Variable `nba_to_bronze_schedule`) |
| `utilities/airflow-dags/hcm_analytics_deploy/` | One Airflow 3.0.6 container. `build.sh` fetches upstream DAGs + DDL at pinned commits, applies `hcm_analytics.patch`, adds our files, `supervisor_next_best_action*` and `insights-engine` into git-ignored `stage/`, fills `Dockerfile.template` from a git-ignored `secrets.env`; runtime settings of the NBA DAG via optional `AIRFLOW_ENV_FILE`, which can also move the pipeline to another ClickHouse database (`HCM_CH_DATABASE`, HTTPS via the connection's `secure` extra) and Airflow's metadata to Postgres. 3 parallel tasks. `clickhouse_dump`/`clickhouse_restore` DAGs move all ClickHouse data through the Airflow container (ClickHouse resize without a volume). `DEPLOY.md`: step-by-step deploy of a separate copy that leaves the live stack alone |
| `utilities/superset-dashboards/azt_supervisor_eod/` | Superset export `bundle/`; `deploy_marts.py` + `sql/` for the `su_azt_*` marts; `build_dashboard.py` builds dashboard, roles, RLS and users; `check_dashboard.py` checks RLS |

- Frozen history: `hcm_analytics_deploy/freeze_history.py` (run once, by hand) keeps the gold rows of finished
  campaigns in `analytics_hist`, so the hourly gold views (now writing to `analytics_live`, as user `mart_live`
  with row policies) only recompute new campaigns. `analytics.dm_*` became views: history `UNION ALL` live.
  The AZT dashboard tables `su_azt_*` are frozen whole (`deploy_marts.py --freeze` dropped their views; `--apply`
  brings them back), so the hourly gold run refreshes only the 34 upstream live marts.
- Load rules: every project of the tenant; other tables through their parent. A table is re-read only when its
  `pg_stat_user_tables` counters change. New campaigns bring activity only from `pg_reload_from` on.
- Dashboard personas: role `AZT Campaign Manager` (all facilities), `AZT HF Supervisor` (own facility via
  `analytics.su_azt_user_facility`). Needs Superset flags `ENABLE_TEMPLATE_PROCESSING` and `DASHBOARD_RBAC`.
