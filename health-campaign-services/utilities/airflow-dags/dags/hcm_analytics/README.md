# hcm_analytics: HCM analytics pipeline DAGs (Airflow 3)

The DAGs that build the ClickHouse analytics layers for HCM campaigns:
bronze (`analytics.stg_*`) → silver (`*_entity`, `*_campaign_field`) → gold (`dm_*` marts) → Superset.

The layout follows `utilities/airflow-dags/dags/hcm_analytics` on the
[`airflow-godeep`](https://github.com/egovernments/health-campaign-services/tree/airflow-godeep/utilities/airflow-dags)
branch. This folder holds only what this team wrote: `pg_to_bronze`, a bronze loader that reads
Postgres directly for deployments without Kafka, and its helpers. The silver and gold DAGs are not
copied here: [`build.sh`](../../hcm_analytics_deploy/build.sh) fetches them from `airflow-godeep` at a
pinned commit and applies our changes from [`hcm_analytics.patch`](../../hcm_analytics_deploy/hcm_analytics.patch).

```
                    HCM Postgres (one tenant schema + public)
                              │  ClickHouse postgresql() table function, named collection pg_hcm
                              ▼
 pg_to_bronze  (hourly)   analytics.stg_*  (bronze, ReplacingMergeTree)
                              │  only when a bronze row is newer than the last silver window
                              ▼
 bronze_to_silver_task_orchestrator   22 entity transformations, one task each
                              │  emits the SILVER_TABLES_ASSET Asset
                              ▼
 silver_to_gold_mart_refresh          refreshes every refreshable mart view, dependencies first
                              ▼
                          Superset dashboards
```

## Files

In this folder:

| File | What it is |
|---|---|
| `pg_to_bronze.py` | DAG. Copies the HCM Postgres tables of one tenant into bronze, then triggers silver for exactly the window it loaded. |
| `boundary_levels_from_clickhouse.py` | Optional replacement for the boundary-service lookup (see below). |
| `clickhouse_dump_restore.py` | DAGs `clickhouse_dump` / `clickhouse_restore` (manual): move all ClickHouse data through this container, e.g. to resize a ClickHouse without a persistent volume. |
| `.airflowignore` | Keeps the helper modules out of DAG discovery (glob syntax). |

Fetched from `airflow-godeep` by `build.sh`:

| File | What it is |
|---|---|
| `sql_based_dags/bronze_to_silver_task_orchestrator.py` | DAG. Runs every entity transformation as a task of one run, for a `{start_time, end_time}` window. |
| `sql_based_dags/*_transformation.py` | One DAG per silver entity (unscheduled; the orchestrator runs them). Built from a SPEC by `sql_flatten_common.py`. |
| `silver_to_gold_mart_refresh.py` | DAG. Refreshes the gold marts one at a time after each silver run. |
| `raw_event_bronze_config.py` | Postgres column → bronze column mapping per table. It is shared with the Kafka path, so bronze looks the same whichever way rows arrive. |
| `clickhouse_utils.py`, `egov_api_utils.py` | ClickHouse client and eGov service lookups (user, MDMS). |

The Kafka path of the upstream branch (`raw_event_to_bronze_orchestrator.py`,
`raw_event_bronze_processor.py`) is not fetched. Add those files to `build.sh` if the deployment has Kafka.
Deployment files (Dockerfile, start script, ClickHouse DDL) are in
[`../../hcm_analytics_deploy`](../../hcm_analytics_deploy).

## pg_to_bronze

Every hour, ClickHouse reads Postgres itself:
`INSERT INTO analytics.stg_x SELECT … FROM postgresql(pg_hcm, schema = …, table = …)`.

- **No password in code.** `pg_hcm` is a ClickHouse named collection (server config) with a read-only
  Postgres login.
- **Scope.** Every project of the tenant is loaded. Each other table is scoped through its parent:
  - projects → tasks, beneficiaries, staff, targets, stock, …
  - beneficiaries → individuals → household members → households → addresses
  - Small tenant-wide tables (facility, product, attendance, PGR, expense, …) are copied whole.
- **Only changed tables are read.** A table is re-read only when its Postgres `pg_stat_user_tables`
  counters change. It is then read from *newest bronze `lastmodifiedtime` − `pg_overlap_minutes`*.
  The overlap is safe because bronze is a ReplacingMergeTree.
- **Cut-off for activity data.** Activity rows (tasks, referrals, stock, …) are read only from
  `pg_reload_from` on in two cases:
  - projects seen for the first time after the initial load, so a new campaign brings its new
    rows but not its history;
  - every activity table after a reload into an empty ClickHouse.

  Reference data (projects, staff, facilities, products, boundaries) is always loaded whole.
- **Empty ClickHouse.** If ClickHouse starts empty (no persistent volume), `ensure_schema` applies
  every `*.sql` in `PIPELINE_DDL_DIR` and records the cut-off.
- **Silver only when needed.** Silver is skipped when no bronze row is newer than the last silver
  window. The window end is saved in `analytics.pg_load_state`, so rows loaded by a failed run are
  picked up by the next one.
- **Boundary levels.** `lkp_boundary_levels` is rebuilt every run from `public.boundary_relationship`.

### Airflow Variables (all optional)

| Variable | Default | Meaning |
|---|---|---|
| `pg_source_schema` | `kb` | Postgres schema (= tenant) to load |
| `pg_reload_from` | `2026-12-22T00:00:00Z` | Cut-off for activity rows, see above |
| `pg_overlap_minutes` | `30` | Re-read window behind the newest bronze row |
| `pg_to_bronze_schedule` | `@hourly` | Schedule of `pg_to_bronze` |
| `pg_campaigns` | `[]` | Campaign names for the checklist loader (off by default, see `PLAN`) |

The upstream DAGs' own Variables (`task_orchestrator_*`, `mart_refresh_*`) are described in their
docstrings.

### Environment

| Variable | Used by |
|---|---|
| `AIRFLOW_CONN_CLICKHOUSE_DEFAULT` | ClickHouse connection; its database is `analytics` |
| `PIPELINE_DDL_DIR` | DDL applied by `ensure_schema` (default `/opt/airflow/ddl`) |
| `BOUNDARY_LEVELS_FROM_CLICKHOUSE=1` | Silver takes boundary levels from `lkp_boundary_levels` instead of the boundary-service, which needs a login |
| `EGOV_USER_SERVICE_BASE_URL`, `EGOV_MDMS_SERVICE_BASE_URL`, `EGOV_MDMS_SEARCH_PATH` | eGov lookups in silver |
| `DATABASE_URL` | Only the checklist loader: read-only Postgres URL |

## Changes to the shared silver code (`hcm_analytics.patch`)

| Change | Why |
|---|---|
| `hierarchy_type` defaults to `'ADMIN'` when a project has no `additionalDetails.hierarchyType` (all entity transformations) | Some projects do not set it. Without the default, their rows get an empty hierarchy and no boundary levels. |
| Optional `BOUNDARY_LEVELS_FROM_CLICKHOUSE` hook at the end of `sql_flatten_common.py` | Used where the boundary-service cannot be called |
| Unused imports removed (`sql_flatten_common`, `bill_transformation`, `service_task_transformation`), one trailing space (`egov_api_utils`) | Lint only |

## Checks

- Tests: `python -m pytest utilities/airflow-dags/tests` (the team CI runs them on every push).
  They replace Airflow, pendulum and ClickHouse with stand-ins (`tests/hcm_analytics_fakes.py`).
- `ruff check --select E,F,W,B --line-length 120` reports only long lines (SQL text).
- The refactored `pg_to_bronze.py` was compared with the deployed version using a recording fake
  ClickHouse client. It generates the same statements for a first load, an incremental run and a
  reload after data loss.
