# Mapping HCM data to FieldWatch tables

Where each check can find its data in HCM. The Java engine in `team-unknown/fieldwatch` reads HCM's own Postgres
tables, read only. **Never commit real data.**

| Data | Columns the checks use | HCM source (model / table) |
|---|---|---|
| Delivery events | event_id, worker_id, team_id, household_id, beneficiary_id, beneficiary_name, age_months, quantity, ts, arrival_ts, lat, lon | `Task` + `TaskResource` (quantity), `Address` lat/lon; analytics: `project_task_entity` |
| Gps pings | worker_id, ts, lat, lon, arrival_ts | `UserAction` / user-location records (tracker is OFF in the app today) |
| Sync records | worker_id, sync_ts | sync records; analytics: `dm_cdd_sync_hourly`, `dm_user_sync` |
| Load issued | worker_id, issued, returned | `Stock` warehouse -> STAFF issues and returns; analytics: `stock_entity` |
| Households, Beneficiaries | household_id, assigned_worker, lat, lon | Household, Individual, ProjectBeneficiary |
| Team areas | team_id -> polygon | boundary geometry; **HCM boundaries often have no polygons**, derive from household points |
| Workers, Teams, Supervisors | ids, team->supervisor | `ProjectStaff`, `project_staff_entity` |

## Things that will bite on real data

* A delivery's saved location may be the **household's**, not the worker's phone (the
  flow-builder config takes `householdLatLng`). The location check is only meaningful once
  the real GPS at delivery time is captured.
* `ts` should be the phone's time, not server `created_time`. Confirm which one you have;
  the working-hours check and event-to-flag metric depend on it.
* Real GPS in the hackathon copy is shifted for anonymity: allow for the shift in the distance limit.
* `arrival_ts` (when the server received a record) drives detection time. If unavailable, use
  `ts` plus a typical sync delay, and say so.
* In Postgres, phone time is `clientcreatedtime` and server time is `createdtime`, both in milliseconds. Only
  server time has an index on `project_task`, so always limit by it.
* `stock.facilityid` and `stock.transactingpartyid` are empty. Use `senderid` and `receiverid` with their types.
  Whether stock was accepted, rejected or is still in transit is only in `additionaldetails`.
* `project_target` has an `INDIVIDUAL` and a `PRODUCT` row. `INDIVIDUAL` counts children, `PRODUCT` counts
  treatments, several per child. Compare children reached with `INDIVIDUAL`.
* `individual` keeps only the newest birth date and the time of the last edit, not which field changed or what it was before.
  An earlier dose shows the age range the child had then, because the app offers only the medicine for that age.
* `user_action` is empty for our state, so there are no GPS pings. Skip a position that is missing or 0.
* The analytics copy in ClickHouse starts its days at midnight UTC (`task_dates`), 05:30 in India. We use local midnight.
