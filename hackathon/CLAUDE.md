# Folder guide: `hackathon/`

What each file and folder here holds. This repository is **public**: never commit credentials, hostnames, campaign numbers, real figures, record values or personal data.

## Files

| File | What it is | Notes |
|---|---|---|
| `README.md` | How teams claim a use case, add GitHub usernames and rebuild the dashboard. | Organisers' file. |
| `teams.yml` | The teams, their members' GitHub usernames and their use-case claim. | Change only through a PR to `main`: the dashboard reads it from `main`. |
| `usecases.yml` | The use cases, with SPOC and SME panel. | Organisers' file. |
| `COMBINED_REPORT (1).xlsx` | A sample output of the combined child report. | **Never commit**: it contains children's names. |

## Folders

| Folder | What it holds | Notes |
|---|---|---|
| `scripts/` | `build_pulse_data.py` reads `teams.yml` and recent commits and writes the dashboard data. `combined_report_v5.py` is the existing Elasticsearch script that builds the combined child report. | `combined_report_v5.py` is local only (not in git). |
| `ddl/` | Reference DDL for the marts and views on the hackathon ClickHouse server, in build order: `07` mart tables, `08` coverage, `09` complaints, `10` overview, `11` inventory, `12` dashboard, `13` KPI queries, `14` sync, `15` referral. | Reference only, do not run. The server already has these objects. |
| `ddl/16_combined_child_report_mart.sql` | Draft mart for the combined child report: one row per child per cycle, with a report query that rebuilds the Excel's columns. | Not on the server. Local only. Needs a write account and a heavy one-time build. |
| `catalog/` | `data_dictionary.sql`: the data dictionary as ClickHouse tables (`catalog_tables`, `catalog_columns`) and a `catalog_column_drift` view that compares it with the real tables. | Needs a write account. Run with `clickhouse-client --database analytics --multiquery < data_dictionary.sql`. |

## Data

- The ClickHouse database `analytics` is a static snapshot with the pre-December 2026 layout. Nothing loads new data and the marts never refresh, so plan on the tables as they are.
- Silver tables (`*_entity`) keep old row versions: read them with `FINAL`, after filtering. The marts (`dm_*`) do not need it.
- Keep connection settings outside the repository.
- Never read individual beneficiary records. Use table structures and totals.

## Git

- Work on the `unifyhack` branch. Commit or push only when your user asks.
- Never commit Excel reports, `.env` files or a data dictionary workbook with sample values.
