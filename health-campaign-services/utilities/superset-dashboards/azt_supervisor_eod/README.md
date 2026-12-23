# AZT Supervisor End of Day Report (Superset)

Daily supervision dashboard for campaign AZT (tenant `kb`, azithromycin for children 1–59 months). It
runs on the gold tables built by the [`hcm_analytics`](../../airflow-dags/dags/hcm_analytics) pipeline.

There are two personas:

| Role | Sees |
|---|---|
| `AZT Campaign Manager` | every health facility |
| `AZT HF Supervisor` | only the health facility mapped to their login, enforced by a row-level-security (RLS) rule on every dataset |

The dashboard has five tabs: **Teams today** (KPI cards, findings, team table, hourly sync grid),
**Map** (treatments, missed children and team routes), **Communities**, **Drug stock** and
**Metric definitions**.

```
analytics.*_entity (silver)
        │  sql/su_azt_*.sql, refreshable materialized views, every hour  ← deploy_marts.py
        ▼
analytics.su_azt_{days,names,task,team_day,sync_hour,locality,points,routes}
        │  Superset datasets, charts, dashboard, roles, RLS, users        ← build_dashboard.py
        ▼
AZT Supervisor End of Day Report  (slug azt-supervisor-eod)
```

## Files

| Path | What it is |
|---|---|
| `bundle/` | Superset export of the dashboard: YAML for the dashboard, 24 charts, 8 datasets and the database, as written by *Export* in Superset 6.1. The database password is masked. |
| `sql/su_azt_*.sql` | One query per gold table, run as a refreshable materialized view |
| `deploy_marts.py` | Creates the `su_azt_*` tables and views in ClickHouse. `--write` regenerates [`95_supervisor_azt.sql`](../../airflow-dags/hcm_analytics_deploy/ddl/95_supervisor_azt.sql), which the pipeline applies when ClickHouse starts empty. |
| `build_dashboard.py` | Builds or updates everything in Superset through the REST API: datasets, charts, dashboard, roles, RLS rule, users and the login → facility mapping. It is the source of truth; `bundle/` is exported from what it builds. |
| `check_dashboard.py` | Runs every chart's query as a given user and prints row counts and facility counts (no row data). Use it to check RLS. |
| `nba_sql/*.sql` | Superset virtual datasets on the next-best-action cards, which DAG `nba_to_bronze` copies from the team's Postgres (`nba.recommendation`, `nba.decision`) into ClickHouse. See [Next-best-action tables](#next-best-action-tables). |

## Next-best-action tables

Three tables read the supervisor next-best-action job's results. They were added in Superset by hand, on the
pipeline's ClickHouse database `dailydozen_workspace`; `build_dashboard.py` does not build them yet.

| Dataset (`nba_sql/`) | Chart | Dashboards | What it shows |
|---|---|---|---|
| `nba_actions.sql` | Actions for tonight's review meeting (Teams today) | both | Current cards with a team, one row per card. A card can name several teams (`team_names` = "TM-a, TM-b"); the query applies the Team filter itself and keeps a card when any of its teams is picked, so its column is `teams`, not `team`. Area codes in `detail` and `locality` are shown as names (`su_azt_names`). |
| `nba_repeats.sql` | Repeated recommendations by team (Teams today) | both | Per team, health facility and rule (with its name and severity): on how many campaign days the same recommendation was made, counted up to the latest day picked in the Campaign day filter (no day: the round's last day). A card with several teams counts for each of them. |
| `nba_rule_feedback.sql` | Rule feedback: approved and disapproved (own tab **Rule feedback**) | campaign manager only | Every rule of the campaign with its name and severity: recommendations made (column `cards`), times approved (`ACCEPTED`) and disapproved (`REJECTED`) by supervisors, and the last time of each. A rule that never fired shows 0. |

All three are limited to campaign `CMP-2026-02-12-999001`; `nba_actions` and `nba_repeats` also to round 3. Rule
names and severities come from the latest successful run of the job (`nba.run.rules`, copied as `stg_nba_run`
by `nba_to_bronze`), with thresholds filled into the titles, so a rule changed in MDMS shows after the next run.

`nba_actions` and `nba_repeats` are in the supervisors' RLS rule (own health facility, by `hf_code`). Set by hand
in Superset too: `cards` is labelled "Recommendations made", and the repeats chart is in the scope of the LGA,
Ward, Health facility, Team and Campaign day filters.

## Prerequisites

- ClickHouse with the `hcm_analytics` pipeline tables in database `analytics`.
- A Superset database connection named **`ClickHouse (team)`** to that ClickHouse (driver `clickhousedb`).
- `superset_config.py`:
  ```python
  FEATURE_FLAGS = {"ENABLE_TEMPLATE_PROCESSING": True,  # the RLS rule uses {{ current_username() }}
                   "DASHBOARD_RBAC": True}              # dashboard access by role
  ```

## Deploy

**1. Gold tables** (once, and again after changing `sql/`):

```
export CH_URL=https://<clickhouse>:8443 CH_USER=admin CH_PASSWORD=...
python deploy_marts.py --apply        # create and fill the su_azt_* tables
python deploy_marts.py --recreate     # after changing sql/: drop, recreate, fill
python deploy_marts.py --write        # regenerate the pipeline's 95_supervisor_azt.sql
python deploy_marts.py --freeze       # stop the hourly refresh, keep the tables (--apply undoes it)
```

The AZT campaign is finished, so on the hackathon sandbox the views are frozen (`--freeze`): the tables
keep the full history and the hourly gold refresh no longer rebuilds them.

**2a. Build with the script** (recommended; it sets up roles, RLS and users too):

```
export SUPERSET_URL=https://<superset> SUPERSET_PASSWORD=<admin password> USER_PASSWORD=<test users' password>
python build_dashboard.py             # safe to re-run: updates in place
```

On a new Superset instance, delete `chart_ids.json` first. The script prints the supervisor logins it
created and the facility each one is mapped to.

Every data dataset is limited to one campaign and one round: `AZT_CAMPAIGN_NUMBER` (default
`CMP-2026-02-12-999001`, synthetic, see [DATA.md](DATA.md)) and `AZT_ROUND` (default 3, the round with
next-best-action cards). So there is no Round filter, and the Campaign day filter lists that round's 5 days.

**2b. Or import the bundle.** Zip it and import it with *Dashboards → Import* or
`superset import-dashboards -p azt_supervisor_eod.zip -u admin`:

```
zip -r azt_supervisor_eod.zip bundle
```

Superset asks for the ClickHouse password on import. An import does **not** bring:
- the roles, the RLS rule or the users;
- correct map layers. The map chart keeps the layer chart ids of the instance it was exported from
  (`deck_slices`), so on another instance re-select its five `AZT SUP layer - …` charts.

Run `build_dashboard.py` afterwards to set all of these.

**3. Check:**

```
CHECK_USER=azt_manager CHECK_PASSWORD=... python check_dashboard.py
CHECK_USER=sup_<facility code> CHECK_PASSWORD=... python check_dashboard.py   # 1 facility expected
```

## Re-exporting the bundle

After changing the dashboard, export it again:
- **Dashboards → ⋯ → Export**, or `GET /api/v1/dashboard/export/?q=!(<id>)`;
- plus the five map layer charts, which the dashboard export leaves out because they are not placed on
  the dashboard: `GET /api/v1/chart/export/?q=!(<layer ids>)`.

Unzip both into `bundle/`.

## Rules

| Rule | Value |
|---|---|
| Campaign days | a fixed set of 15 days: the 5 days with the most treatments in each round (15–19 Feb 2025, 5–9 Sep 2025, 12–16 Feb 2026). Campaign days for this campaign come from activity, not from the project dates (which cover round 1 only). |
| Team | `Team ` + the first 8 characters of the distributor's user id, as in the next-best-action job's cards. |
| Daily target | health facility project's INDIVIDUAL target ÷ the facility's teams ÷ 4 days, on days 1–4 |
| Times | India Standard Time (tenant `kb` is Karnataka) |
| Map | capped at 10,000 points per layer and 1,000 routes, so the manager view does not run out of browser memory |

The *Metric definitions* tab lists every metric and severity rule.
