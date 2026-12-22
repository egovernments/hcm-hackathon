# Mapping HCM data to FieldWatch tables

The engine reads one folder of CSV/JSON (`fieldwatch/dataset.py`). To run on real HCM
data, write an adapter that exports these files; nothing else changes. Real data must stay
on the hackathon sandbox: **never commit it**. Only the synthetic seed lives in this repo.

| FieldWatch file | Columns the checks use | HCM source (model / table) |
|---|---|---|
| `delivery_events.csv` | event_id, worker_id, team_id, household_id, beneficiary_id, beneficiary_name, age_months, quantity, ts, arrival_ts, lat, lon | `Task` + `TaskResource` (quantity), `Address` lat/lon; analytics: `project_task_entity` |
| `gps_pings.csv` | worker_id, ts, lat, lon, arrival_ts | `UserAction` / user-location records (tracker is OFF in the app today) |
| `sync_records.csv` | worker_id, sync_ts | sync records; analytics: `dm_cdd_sync_hourly`, `dm_user_sync` |
| `load_issued.csv` | worker_id, issued, returned | `Stock` warehouse -> STAFF issues and returns; analytics: `stock_entity` |
| `households.csv`, `beneficiaries.csv` | household_id, assigned_worker, lat, lon | Household, Individual, ProjectBeneficiary |
| `team_areas.json` | team_id -> polygon | boundary geometry; **HCM boundaries often have no polygons**, derive from household points |
| `workers.csv`, `teams.csv`, `supervisors.csv` | ids, team->supervisor | `ProjectStaff`, `project_staff_entity` |

## Things that will bite on real data

* A delivery's saved location may be the **household's**, not the worker's phone (the
  flow-builder config takes `householdLatLng`). The location check is only meaningful once
  the real GPS at delivery time is captured.
* `ts` should be the phone's time, not server `created_time`. Confirm which one you have;
  the working-hours check and event-to-flag metric depend on it.
* Real GPS in the hackathon copy is shifted for anonymity: set `tolerance_m` above the shift.
* `arrival_ts` (when the server received a record) drives detection time. If unavailable, use
  `ts` plus a typical sync delay, and say so.
