# AZT campaign data in ClickHouse: how it is stored

Guide for anyone who wants to query the AZT campaign data (azithromycin for children 1–59 months, tenant `kb`)
that the [AZT supervisor dashboard](README.md) is built on. Everything is in one ClickHouse database; no
Postgres access is needed to read it.

> Treat the data as sensitive even though it is anonymised: query aggregates, don't copy rows off the sandbox,
> don't try to re-identify anyone. Logins come from the team; never put them in code or in git.

## 1. Where it is

| | |
|---|---|
| ClickHouse | the organisers' shared ClickHouse (HTTPS, port 443) |
| Database | `dailydozen_workspace` (the only one the team can write to; `analytics` on the same server belongs to the organisers) |
| Tenant | `kb` |
| Campaign | project name **`AZT`**. In HCM this data has no campaign record and so no `CMP-…` campaign number; filter on `project_name = 'AZT'`. Each health facility's project has its own `campaign_number` (`IN_KA_…`), which is a boundary-based code, not a campaign id. |
| Period | silver: all AZT data, 9 Oct 2024 to 23 Feb 2026 (61 days). Dashboard: 15 fixed days only (see `su_azt_days`) |

The next-best-action cards for this data use the label `DEMO-AZT-FEB-2026` (`stg_nba_*` tables). That is a
demo name, not an HCM campaign number.

## 2. Layers

```
HCM Postgres (schema kb)
   │  DAG pg_to_bronze, every 15 min, rows changed since the last load
   ▼
bronze  stg_<entity>        one row per version of a source row      ReplacingMergeTree
   │  DAG bronze_to_silver_task_orchestrator, per window
   ▼
silver  <entity>_entity     one row per record, flattened, with boundary levels   ReplacingMergeTree
   │  DAG silver_to_gold_mart_refresh / dashboard SQL
   ▼
gold    dm_*                generic marts (union of hist_dm_* + live_dm_*)
        su_azt_*            the AZT dashboard's own tables
```

Silver and bronze are `ReplacingMergeTree`: always read them with **`FINAL`** (or deduplicate yourself),
otherwise a record changed twice is counted twice.

## 3. Silver tables used for AZT

| Table | Grain | Key | Main columns |
|---|---|---|---|
| `project_task_entity` | one delivery visit (treated, visited, referred) | `(tenant_id, id)` | `status` (`ADMINISTRATION_SUCCESS` = treated), `task_dates` (day), `project_id`, `project_name`, `user_name`, `created_by`, `boundary_code`, `level_*_code`, `hierarchy_type` |
| `project_entity` | one project (one per health facility and above) | `(tenant_id, id)` | `project_id` (the HCM project id; join tasks on `task.project_id = project.project_id`), `boundary_code`, `level_*_code`, targets |
| `project_beneficiary_entity` | one registered beneficiary in a project | `(tenant_id, id)` | |
| `household_entity`, `household_member_entity` | household / member | `(tenant_id, id)` | `boundary_code`, `level_*_code` |
| `stock_entity`, `stock_reconciliation_entity` | stock movement / count | `(tenant_id, id)` | `event_type` (`RECEIVED`, `DISPATCHED`), `physical_count` |
| `project_staff_entity`, `attendance_log_entity` | staff and attendance | `(tenant_id, id)` | |

`l_<entity>` and `lf_<entity>` are views over the same tables without the frozen campaigns (used by the live
marts). For AZT history, read the base tables.

## 4. Boundary levels (where a record happened)

Every silver row carries its boundary path. For tenant `kb` (hierarchy `ADMIN`):

| Column | Level | Dashboard name |
|---|---|---|
| `level_one_code` | country | |
| `level_two_code` | state | `state_code` |
| `level_three_code` | district (LGA) | `lga_code` |
| `level_four_code` | ward | `ward_code` |
| `level_five_code` | **health facility** | `hf_code` |
| `level_six_code` | community / settlement | `community_code` |

- Code → name: `boundary_hierarchy_localization_dim` (`code`, `value`), or the dashboard's `su_azt_names`.
- Code → full path: `lkp_boundary_levels` (`boundary_code`, `level_*_code`, `chain_complete`), rebuilt by
  `pg_to_bronze` from Postgres `boundary_relationship`.
- A task's health facility is its project's facility: `project_task_entity.project_id` →
  `project_entity.project_id` → `level_five_code`. That is the same link as in Postgres
  (`project_task.projectid` → `project`).

## 5. Gold

| Table | What |
|---|---|
| `su_azt_days` | campaign days: a fixed list of 15 days, the 5 days with the most treatments in each round (15–19 Feb 2025, 5–9 Sep 2025, 12–16 Feb 2026). All other days stay in silver but are not on the dashboard. `cycle_no`, `campaign_day`, `round_label`, `day_label`, `is_target_day` (days 1–4) |
| `su_azt_task` | one row per AZT task on a campaign day, with round/day, path and local time (IST) |
| `su_azt_team_day` | per health facility, team and day: treated, visited, referred, target, stock |
| `su_azt_sync_hour`, `su_azt_locality`, `su_azt_points`, `su_azt_routes`, `su_azt_names` | sync grid, communities, map points and routes, boundary names |
| `su_azt_user_facility` | Superset login → health facility, for the supervisors' row-level security |
| `dm_*` | generic marts of the upstream pipeline: views `hist_dm_*` (finished campaigns, AZT included, copied once) `UNION ALL` `live_dm_*` |

The `su_azt_*` SQL is in [`sql/`](sql). On this database they are plain tables, not refreshed on a
schedule; rebuild them from `sql/` (with `analytics.` replaced by `dailydozen_workspace.`) after changing the
SQL or the silver data.

## 6. Example queries

```sql
-- Treatments per round and state
SELECT d.round_label, t.level_two_code AS state, count() AS treated
FROM dailydozen_workspace.project_task_entity AS t FINAL
INNER JOIN dailydozen_workspace.su_azt_days AS d ON d.event_date = t.task_dates
WHERE t.project_name = 'AZT' AND t.status = 'ADMINISTRATION_SUCCESS'
GROUP BY d.round_label, state
ORDER BY d.round_label, state;

-- Treatments per health facility with its name, on one campaign day
SELECT t.hf_code, any(n.name) AS health_facility, countIf(t.status = 'ADMINISTRATION_SUCCESS') AS treated
FROM dailydozen_workspace.su_azt_task AS t
LEFT JOIN dailydozen_workspace.su_azt_names AS n ON n.code = t.hf_code
WHERE t.cycle_no = 4 AND t.campaign_day = 1
GROUP BY t.hf_code
ORDER BY treated DESC
LIMIT 20;
```

## 7. Data quality notes

- **Boundary levels of the AZT history were repaired on 23 Dec 2026.** About 2.45 M AZT tasks, 0.35 M
  household members and 0.2 k complaints had an empty `hierarchy_type`, so silver's level lookup (which needs
  `ADMIN`) left their levels empty. They were filled in place: tasks from their project's levels 1–5 (plus
  level 6 from their own boundary), household members and complaints from their own boundary. All AZT tasks
  now have a health facility. The rows as they were before are in `<table>__levels_backup`.
  Still without levels: 255 household members and 1,080 complaints that have no boundary code at all.
- Rows loaded since the move to this database get their levels normally.
- 245 tasks have a different facility in silver (from their project) than in `su_azt_task` (built earlier
  from the boundary path). Silver follows the project link.
- Team: `'Team ' + left(created_by, 8)`, the same name the next-best-action cards use.

## Synthetic campaign number

The HCM records for AZT carry no campaign number: bronze has no such column, and the silver pipeline fills `campaign_number` from the project's `reference_id`, which for AZT holds the project's boundary code (the health facility code is also in `level_five_code`). `campaign_id` is empty.

For the dashboard, the synthetic number `CMP-2026-02-12-999001` was set on 24 Dec 2026:

- **Silver:** `campaign_number` on every AZT row (tenant `kb`, all days) of `attendance_log_entity`, `attendance_register_entity`, `hf_referral_entity`, `household_entity`, `household_member_entity`, `pgr_complaints_entity`, `project_beneficiary_entity`, `project_entity`, `project_staff_entity`, `project_task_entity`, `stock_entity` and `stock_reconciliation_entity`, and on the matching rows (same `id`) of `household_campaign_field`, `household_member_campaign_field`, `project_beneficiary_campaign_field`, `project_task_campaign_field` and `stock_campaign_field`. The old values are in `<table>__campaign_backup` (`tenant_id`, `id`, `campaign_number`, `campaign_id`). This is a one-off update: if the pipeline rewrites an AZT row because it changed in Postgres, that row gets the boundary code back.
- **Gold:** column `campaign_number` in every `su_azt_*` table (from `su_azt_days.sql`), shown by the Superset datasets. Every dataset of both dashboards (except the static map legend) filters on `campaign_number = 'CMP-2026-02-12-999001'` in its SQL, the recommendation datasets (`nba_actions`, `nba_repeats`, `nba_rule_feedback`) included; there is no campaign filter control on the dashboard.
- **Bronze:** unchanged.
- **Gold `dm_*` marts:** the live marts read silver through the `lf_*` views, which skip every campaign number in `hist_frozen_campaigns` (the frozen AZT history). `CMP-2026-02-12-999001` was added to that list, so AZT stays out of the live marts and `dm_*` keep showing AZT once, from `hist_dm_*`, under the original facility codes.
