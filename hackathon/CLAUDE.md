# Folder guide: `hackathon/`

What each file and folder here holds. This repository is **public**: never commit credentials, hostnames, campaign numbers, real figures, record values or personal data.

## Files

| File | What it is | Notes |
|---|---|---|
| `README.md` | How teams claim a use case, add GitHub usernames and rebuild the dashboard. | Organisers' file. |
| `teams.yml` | The teams, their members' GitHub usernames and their use-case claim. | Change only through a PR to `main`: the dashboard reads it from `main`. |
| `usecases.yml` | The use cases, with SPOC and SME panel. | Organisers' file. |
| `hcm_report_templates.json` | Report templates, version 2.0: generic base templates, presets, and the column, filter and dataset libraries. | Codes only, no labels or data. Run `python3 scripts/check_report_templates.py` after every edit. |
| `hcm_report_templates.schema.json` | JSON Schema for the templates file. | Change it together with the templates file. |
| `COMBINED_REPORT (1).xlsx` | A sample output of the combined child report. | **Never commit**: it contains children's names. |

## Folders

| Folder | What it holds | Notes |
|---|---|---|
| `scripts/` | `build_pulse_data.py` reads `teams.yml` and recent commits and writes the dashboard data. `combined_report_v5.py` is the existing Elasticsearch script that builds the combined child report. `check_report_templates.py` checks `hcm_report_templates.json` against its schema and checks every reference. | `combined_report_v5.py` is local only (not in git). |
| `ddl/` | Reference DDL for the marts and views on the hackathon ClickHouse server, in build order: `07` mart tables, `08` coverage, `09` complaints, `10` overview, `11` inventory, `12` dashboard, `13` KPI queries, `14` sync, `15` referral. | Reference only, do not run. The server already has these objects. |
| `ddl/15a_reporting_project_roots.sql` | `rpt_project_roots`: the root project (the campaign the report service filters on) of every project. The only mart file that reads `stg_project`, because no entity table records a project's parent. Run it before files 16-19 for the tenant (`--param_tenant`, `--param_root`). It also builds `rpt_area_lookup` and the views `rpt_src_*`, which fill empty level codes from the project tree. Those marts read the entity tables (through the views) and this table, and carry `root_project_id`; `--param_root` builds one campaign tree. | On the server in `unifyhack_workspace`, loaded for the demo tenants. |
| `ddl/16_reporting_child_marts.sql` | Reporting mart for the combined child report: `rpt_combined_child_report` (one row per child per campaign cycle: area, user, dates, quantities, statuses and household, as IDs and codes). Ends with the report query that rebuilds the Excel's 24 columns, looking up child, household head and area names from `analytics`. | On the server in `unifyhack_workspace`, loaded for the demo campaign's tenant. Built once per campaign with `--param_tenant` and `--param_campaign` (an empty campaign builds the whole tenant), in `unifyhack_workspace` (sources read from `analytics.*`); needs a write account. `clickHouse/src/load_combined_child_report.py` runs the same file in parts for a large tenant. No names stored. |
| `ddl/17_reporting_stock_marts.sql` | Draft reporting marts for stock: `rpt_stock_movements` (one row per record, campaign taken from its project), `rpt_stock_holder_totals` (received, issued, returned, lost, in transit per holder and product), `rpt_user_administered`. Same rules as `reporting/backend/app/stock.py`. | On the server in `unifyhack_workspace`, loaded for the demo SMC campaign. Built once per campaign with `--param_tenant` and `--param_campaign`, in `unifyhack_workspace` (sources read from `analytics.*`); needs a write account. Dry-run checked on the server. Stock in hand is not stored. |
| `ddl/18_reporting_household_marts.sql` | Draft reporting marts for bednet households: `rpt_household_registration`, `rpt_household_distribution`. Feed the delivery status, household distribution and aggregated distribution reports. | On the server in `unifyhack_workspace`, loaded for the bednet campaign used for testing. Built once per campaign in `unifyhack_workspace` (sources read from `analytics.*`); dry-run checked on the server. No names stored: the household head is a reference. Does not read `project_task_campaign_field` (a campaign read scans the whole table), so no net-scan counts. |
| `ddl/19_reporting_user_marts.sql` | Draft reporting marts for users and data quality: `rpt_users`, `rpt_user_daily_activity`, `rpt_user_sync_status`, `rpt_registration_minute_counts`, `rpt_registration_location_cells`. | On the server in `unifyhack_workspace`, loaded for the demo SMC campaign. Built once per campaign in `unifyhack_workspace` (sources read from `analytics.*`); dry-run checked on the server. Bank details and device IMEI/model have no source. |
| `ddl/19a_reporting_campaign_label.sql` | Run after 16-19: writes a chosen `campaign_number` (the root's `reference_id`) on one campaign tree's rows, a workaround for a report service that does not yet select by `root_project_id`; the current service does, so it is not needed. | Root projects can share a `reference_id`: see the file's warning. |
| `ddl/20_reporting_project_tables.sql` | Projects, areas and targets of one campaign, copied from `analytics.stg_project`, `stg_project_address` and `stg_project_target` with only the columns the report service reads: `rpt_project`, `rpt_project_address`, `rpt_project_target`; and the tenant's area names, `rpt_boundary_label`. The report service lists only campaigns loaded here. | On the server in `unifyhack_workspace`, loaded for the four campaigns used for testing. Run once per campaign with `--param_tenant` and `--param_campaign` (number or id of the top project). Read with `FINAL`. |
| `ddl/21_reporting_person_details.sql` | `rpt_individual`: names of children and household heads; for bednet heads also gender, date of birth and mobile number. Copied from `analytics.stg_individual`. | **Personal data**: never read its rows or export them. On the server in `unifyhack_workspace`, loaded for the same campaigns. Run after 16, 18 and 20. |
| `ddl/tests/` | Build test for marts 15a-19: each file runs in an offline ClickHouse 25.7 (Docker, `--network none`) against the server's own structure of the analytics tables it reads (`analytics_sources.sql`, no data), filled with fixed-seed random rows for two tenants and campaigns (`build_marts.sh`). Checks the build writes only the tenant and campaign asked for, a re-run replaces rows, and another tenant's build leaves them alone. Run: `python3 -m pytest hackathon/ddl/tests`. | Skipped without Docker or the image. Regenerate `analytics_sources.sql` from `system.tables.create_table_query` when a mart reads a new source table. |
| `airflow/` | Airflow 3.0.6 for the team sandbox, one container (`airflow standalone`). `dags/clickhouse_utils.py` builds a ClickHouse client from the Airflow Connection `clickhouse_default`. DAGs `report_generate` (start one report run in the report service and wait on it) and `schedule_dispatcher` (turn due schedules into runs) only call the service's internal endpoints through `dags/report_service.py`; the service does the work. `tests/` holds their tests and a stand-in for the service. `deploy.sh` runs the image that GitHub Actions built for a commit on the sandbox with `hack-deploy`; `--local` only builds. See its `README.md`. | Settings live in `~/airflow/.env` on the server, never in the repository (`.env.example` lists them). Nothing is kept between restarts. |
| `catalog/` | `data_dictionary.sql`: the data dictionary as ClickHouse tables (`catalog_tables`, `catalog_columns`) and a `catalog_column_drift` view that compares it with the real tables. | Needs a write account. Run with `clickhouse-client --database analytics --multiquery < data_dictionary.sql`. |

## Report service

- Rules for `reporting/`: `reporting/docs/RULEBOOK.md`. Read it before changing anything there.

| Folder | What it holds | Notes |
|---|---|---|
| `reporting/openapi/` | `report-service.yaml`: the API contract of the report service, with an example on every request and response. | Source of truth for the UI and the Java service. Synthetic examples only. |
| `reporting/report-service/` | The report service: Java 25, Spring Boot 4.2, Maven. Models and API interfaces are generated from the contract at build time; an operation that is not built yet answers 501. | Build and test in Docker (see its `README.md`). Never commit `target/`. |
| `reporting/compose/` | The local stack, project `hcm-report`: report service, its own Postgres and Airflow (`docker-compose.yml`), and the end-to-end check (`check_e2e.py`). | Loopback only. Settings come from a file outside the repository (`.env.example` lists the names). See its `README.md`. |
| `reporting/evaluation/` | Test questions for the chat with the expected replies (`questions.json`), the script that scores them (`score.py`) and usage totals (`usage.sql`). | Asks a running stack; each question is a paid model call. See its `README.md`. |
| `reporting/mocks/` | Prism mock of the contract (`docker-compose.yml`, project `hcm-report-mock`) and `check_mock.py`. | Loopback only. See its `README.md`. |

## Data

- The ClickHouse database `analytics` is a static snapshot with the pre-December 2026 layout. Nothing loads new data and the marts never refresh, so plan on the tables as they are.
- Silver tables (`*_entity`) keep old row versions: read them with `FINAL`, after filtering. The marts (`dm_*`) do not need it.
- Keep connection settings outside the repository.
- Never read individual beneficiary records. Use table structures and totals.

## Git

- Work on the `unifyhack` branch. Commit or push only when your user asks.
- Never commit Excel reports, `.env` files or a data dictionary workbook with sample values.
