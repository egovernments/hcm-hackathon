# DevOps context: `health-campaign-devops/` + `.github/`

For coding agents. Verified by reading files on branch `the-daily-dozen` (2026-12-22); **(inf)** = inference.
Do not deploy, run terraform/kubectl or decrypt anything. Never copy values out of env or secrets files.
Paths below are relative to `health-campaign-devops/` unless they start at repo root.

## 0. Team changes on `the-daily-dozen`
- **No branch changes under `health-campaign-devops/`** (only history there: the source snapshot `c6c2783`).
- `.github/` changes on the branch are hackathon dashboard commits (Pages build/deploy, team-branch trigger).
- The team's deployable work is in `health-campaign-services/utilities/airflow-dags/` (section 6) and is
  **not wired into devops**: no env file mentions `airflow` or `supervisor`.
- Branch `the-daily-dozen-pipeline` adds the HCM analytics pipeline (`airflow-dags/dags/hcm_analytics`) and the AZT
  supervisor dashboard (`utilities/superset-dashboards/`). They are deployed by their own container
  (`airflow-dags/hcm_analytics_deploy/`), **not through devops** either.

## 1. Layout
```
deploy-as-code/
  helm/charts/
    common/              library chart: _deployment, _service, _ingress, _cronjob, _statefulset, _helpers ...
    cluster-configs/     namespaces, ConfigMaps, Secrets, root ingress, RBAC, external DB service
    backbone-services/   kafka-v2, zookeeper-v2, kafka-connect, elasticsearch, redis, postgres, airflow, nginx-ingress, monitoring ...
    core-services/       egov-persister, egov-indexer, egov-mdms-service, egov-user, zuul, egov-workflow-v2 ...
    health-services/     project, individual, household, facility, product, stock, referralmanagement,
                         health-attendance, health-hrms, transformer
    business-/municipal-services/, frontend/, utilities/, ispirit/, ukd-rainmaker-customization/
  helm/environments/     health-{dev,qa,demo}.yaml, health-{dev,qa,demo}-secrets.yaml, health-secrets.yaml
  helm/product-release-charts/Health/   dependancy_chart-health[-qa|-demo]-v1.0.yaml
  helm/.sops.yaml        SOPS rules (kms + pgp)
  egov-deployer/         Go CLI that renders and applies charts
  infra-provisioner/     interactive Go installer (infra_setup.go)
infra-as-code/terraform/ per-environment roots + modules/; ansible/ (kubespray)
```
`CODEOWNERS` assigns env files by prefix. `.gitmodules` declares `ci-as-code` (CIOps repo); it is not present in this tree.

## 2. How a service is deployed
```
cd deploy-as-code/egov-deployer
go run main.go deploy -e health-dev [-c] [-p] 'project:<tag>,household:<tag>'
go run main.go deploy -e health-dev -s Health -v health-v1.0      # whole release chart
```
- `-e` env name, `-c` also apply cluster-configs (decrypts `<env>-secrets.yaml` with sops), `-p` print only,
  `--helm-dir` defaults to `../helm`. **Without `-p` it runs `kubectl apply` on the current context.**
- Chart lookup is by the directory name of any `values.yaml` (or `<name>-values.yaml`); image repo name must match it.
- Per service: `helm dep update`, then `helm template -f environments/<env>.yaml --set name=... --set image.tag=...`.
  The same tag is set on `initContainers.dbMigration.image.tag`. With no tag, it reads the running one from the cluster.
- Release chart: modules prefixed `m_` are roots; `dependencies` are resolved by module name. Entries are `repo/name:tag`.
- Service chart = `Chart.yaml` (depends on `file://../../common`), `values.yaml`, `templates/` with one-line
  `{{- template "common.deployment" . -}}` etc.

## 3. Configuration and env vars
Effective values: `common/values.yaml` + chart `values.yaml` + env file. A **top-level key in the env file named
after the service** (e.g. `egov-persister:`) overrides chart values (`common/templates/_helpers.tpl`).

| Need | Where |
|---|---|
| Service-specific env vars, Kafka topic names, idgen formats | chart `values.yaml`, `env: \|` block (templated) |
| Java defaults (datasource, timezone, flyway off in app) | `common/values.yaml` `extraEnv.java` |
| Shared config (`db-url`, `kafka-brokers`, `es-indexer-host`, tenant id, timezone) | env file `cluster-configs.configmaps.egov-config.data` |
| In-cluster service URLs | env file `cluster-configs.configmaps.egov-service-host.data`, consumed via `configMapKeyRef` |
| Credentials | `<env>-secrets.yaml` (SOPS) -> `charts/cluster-configs/templates/secrets/*` -> `secretKeyRef` |
| Heap / memory / replicas | env file `<service>:` `heap`, `memory_limits`, `replicas` |

`health-dev.yaml` top level: `global` (domain), `cluster-configs`, then per-service blocks, including
`kafka-v2`, `zookeeper-v2`, `elasticsearch-*`. qa/demo have their own files with differing top-level keys.

**DB:** external Postgres; URL comes from `egov-config`; the `db` Secret supplies app and flyway users.
Schema migration is an init container (`initContainers.dbMigration.enabled`, image `<service>-db`, `schemaTable`).
`cluster-configs/templates/services/db-*.yaml` can expose an external DB as a Service when `db-ips` is set.
An in-cluster `backbone-services/postgres` chart also exists.

**Kafka:** `backbone-services/kafka-v2` (cp-kafka 5.2.2, chart default 3 replicas), `zookeeper-v2`; brokers via
`egov-config.kafka-brokers`. `kafka-connect` has a second `kafka-connect-infra-values.yaml` release;
`kafka-connect-restart-tasks` is a daily cron. Connector definitions were not found in the files read.

## 4. Persister / indexer / MDMS config
Config YAMLs are **not in this repo**. A git-sync init container clones them into `/work-dir` at pod start
(SSH key from Secret `git-creds`).

| What | Source repo / branch (dev env) | Registered in |
|---|---|---|
| Persister | `egovernments/health-campaign-config` `DEV`, `egov-persister/*.yml` | env `egov-persister.persist-yml-path` (comma-separated `file:///work-dir/...`) |
| Indexer | same repo, `egov-indexer/*.yml` | env `egov-indexer.egov-indexer-yaml-repo-path` |
| Audit service persister | same repo, raw GitHub URL | env `audit-service.persist-yml-path` |
| MDMS | `egovernments/health-campaign-mdms` `DEV` | env `egov-mdms-service` (`mdms-path`, `masters-config-url`) |

- Chart defaults under `core-services/egov-{persister,indexer}` point at `egovernments/configs` `master`; the env file wins.
- Health charts also declare `persist-yml-path` / `indexer-yml-path` in `values.yaml`, but the shared persister/indexer
  read their own lists above **(inf: editing the service chart key alone does not register a mapping)**.
- A new mapping = file in the config repo + append to the env list (every env) + restart the pod (init container re-clones) **(inf)**.

## 5. Airflow (in devops)
- Chart: `backbone-services/airflow` (community chart, `values.yaml` ~2000 lines). Image `apache/airflow:2.1.4`, `CeleryExecutor`.
- DAGs by git-sync (`dags.gitSync`): default repo `pmidc-digit/utilities`, `egov-national-dashboard-accelerator/dags`,
  branch `develop`. Unrelated to this team's DAG.
- Not listed in the Health release charts and has no override block in the health env files.

## 6. Team DAG: `health-campaign-services/utilities/airflow-dags/` (repo root)
- `dags/supervisor_next_best_action_daily.py` (`dag_id=supervisor_next_best_action_daily`, hourly, each campaign before its own meetingTime) + package
  `dags/supervisor_next_best_action/` (`db_store.py`, `nba_reads.py`, `campaigns.py`, `clickhouse_retry.py`). The engine it runs is `health-campaign-services/insights-engine/`.
- `run_engine` inserts into Postgres `nba.run`, `nba.signal`, `nba.facility_day` and `nba.recommendation` itself (`INSIGHTS_DB_*` or `INSIGHTS_DATABASE_URL`,
  a login with SELECT and INSERT; the same database as the app service). Tables: `recommendation-engine/engine/postgres_tables.sql`.
- Rules come from the MDMS schema in `MDMS_SCHEMA_CODE` (default `HCM-INSIGHTS.Ruleset`; in the shared `HCM.NBA_RULES` only the `INSIGHTS.*` records are read), in the tenant `MDMS_TENANT_ID` (not set: the campaign's own tenant). All settings, passwords too, can also be set in the JSON Airflow Variable `supervisor_nba_config`, which wins over env; queries read ClickHouse; one campaign JSON file per campaign in `NBA_CAMPAIGNS_DIR`.
  The DAG uses an Airflow pool `ch_analytics`, created once.
- **Deploy gap:** it imports `airflow.sdk` (Airflow 3 task SDK); the fallback covers only the exception classes, so it
  **will not import on the chart's Airflow 2.1.4 (inf)**. To deploy, someone must still: provide Airflow 3, point DAG sync
  here, install the engine's `requirements.txt`, set env vars/connections, create pool `ch_analytics`, and apply `recommendation-engine/engine/postgres_tables.sql`.
- **Analytics pipeline** (`dags/hcm_analytics/`, branch `the-daily-dozen-pipeline`): also Airflow 3. Deployed with
  `hcm_analytics_deploy/build.sh` as one Airflow 3.0.6 container (LocalExecutor, SQLite, no volume); secrets from a
  git-ignored `secrets.env`; upstream DAGs and DDL fetched at pinned commits plus `hcm_analytics.patch`. To run it on the devops chart instead,
  the chart needs Airflow 3 and `dags.gitSync` pointed at `utilities/airflow-dags/dags` on this branch.

## 7. Terraform (`infra-as-code/terraform/`)
| Root | Cloud | Notes |
|---|---|---|
| `dev-eks`, `qa`, `qa-eks`, `staging`, `fsm-eks`, `mGramSeva-dev` | AWS EKS | S3 backend, `remote-state/` bootstrap; network, IAM users, ES/Kafka/ZK volumes; only `dev-eks` has module `db` |
| `sample-eks-ng` | AWS | EKS with `modules/node-pool/aws` |
| `egov-cicd`, `spin` | AWS | Jenkins / Spinnaker clusters |
| `node-pool` | AWS | standalone EKS node group |
| `dev`, `demo`, `aks-ifix-dev` | Azure AKS | `dev`, `demo` include Postgres |
| `sample-gke` / `sample-oci` | GCP / OCI | samples |

Modules: `modules/{db,kubernetes,node-pool,storage}/<cloud>`. `kubernetes_version` defaults are old (1.15-1.21).
No root is named for a health environment; which one provisions `health-dev` is not determinable from the code.

## 8. CI workflows
| File | Trigger | Does |
|---|---|---|
| `.github/workflows/pulse.yml` (repo root) | push to `main`, cron 5 min, manual | builds the hackathon board from `main` (`hackathon/scripts`, `docs`), deploys Pages |
| `.github/workflows/pulse-trigger.yml` | push to any non-`main` branch | dispatches `pulse.yml` on `main` |
| `.github/workflows/recommendation-engine.yml` | pull request, push to `the-daily-dozen`, when the engine or the DAGs change | lint, tests, pip-audit, gitleaks, CodeQL |
| `.github/workflows/console.yml` | the same, when `campaign-manager` or `recommendation-engine/mdms` changes | tests of the campaign-manager module |
| `health-campaign-devops/.github/workflows/create_cluster.yaml` | push `master`/`kubernetes-1.27`, manual | terraform apply + DIGIT install on AWS |
| `health-campaign-devops/.github/workflows/scorecard.yml` | push, weekly | OpenSSF Scorecard |

- No workflow builds or deploys application code here. Only the engine, the DAGs and the campaign-manager module are tested.
- The nested `.github/` is not at the repo root, so GitHub does not run it in this monorepo.
- `create_cluster.yaml` and root `README.md` reference paths that do not exist (`terraform/sample-aws`,
  `terraform/scripts`, `config-as-code/`, `deploy-as-code/deployer`): stale, do not rely on them.
  `infra_setup.go` also defaults to `sample-aws`.

## 9. Where to change X
| Task | Change |
|---|---|
| New service | chart dir under `helm/charts/<group>/<name>/` (copy `health-services/project`); add `<name>:tag` to release charts; `egov-service-host` entry in each env; zuul whitelist in env `zuul:` if it needs open/mixed-mode endpoints |
| Bump version | tag in `product-release-charts/Health/*.yaml` |
| Env var / topic name | chart `values.yaml` `env:`; per-env difference in env file |
| Secret | `<env>-secrets.yaml` via SOPS (a human with keys) + template in `cluster-configs/templates/secrets/` |
| Persister mapping | config repo file + env `egov-persister.persist-yml-path` |
| Indexer mapping | config repo file + env `egov-indexer.egov-indexer-yaml-repo-path` |
| MDMS data | `health-campaign-mdms` repo (not here) |
| DB migration | service's `-db` image (service source code); toggle in chart `initContainers.dbMigration` |
| DAG | this team: `health-campaign-services/utilities/airflow-dags/dags/`; devops sync source: `airflow/values.yaml` `dags.gitSync` |
| Analytics pipeline container | `health-campaign-services/utilities/airflow-dags/hcm_analytics_deploy/` (`Dockerfile.template`, `build.sh`, `ddl/`) |
| Kafka / ES sizing | env `kafka-v2:`, `elasticsearch-*:` blocks |
| Cloud resources | `infra-as-code/terraform/<root>/` |
