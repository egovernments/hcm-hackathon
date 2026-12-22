# Data context

Table structures from the `analytics` database (ClickHouse). Structures only: no records.

## Connect
Get a read-only account privately. Keep the settings in `~/.config/unifyhack/clickhouse.env`, outside the repository:

```
CLICKHOUSE_HOST=
CLICKHOUSE_PORT=
CLICKHOUSE_USER=
CLICKHOUSE_PASSWORD=
CLICKHOUSE_SECURE=true
```

Creating views needs a separate account with write access.

## What to know
- Area levels are `level_one_code` to `level_nine_code`; names come from the localization table.
- `boundary_hierarchy_dim` is empty.
- Aggregate-state columns need merge functions, for example `uniqExactMerge(administered_uniq)`.
- Count children as successful administration, delivered to an individual, per `cycle_index`.
- The target is per cycle and the same in every cycle.
- The existing campaign coverage table adds cycles together; do not use it for coverage.
- Always filter by tenant and campaign. Several tables hold tens of millions of rows or more.

## Which tables to use
- Detail reports: prefer the `*_entity` tables. They already carry campaign number, area codes, user names and product, so they need fewer joins. They are sorted like the `stg_` tables, so they are not faster by themselves.
- There is no `individual_entity`: names still come from `stg_individual`.
- Coverage totals: keep using the `dm_` summary tables.

## Stock
- A stock record can carry a different campaign number from its project's. Do not filter `stock_entity` by its own `campaign_number`; link through the project:
  `project_id IN (SELECT project_id FROM analytics.project_entity WHERE tenant_id = ? AND campaign_number = ?)`
- `project_entity` has several rows per project (one per target type), so use `IN`, not a plain join, or quantities are counted more than once.
- For SMC, filter by product (`SPAQ 1`, `SPAQ 2`), not by project type: several project types deliver and stock them.
- `dm_stock_transactions` and `dm_stock_balance` use the stock record's own campaign number. Replace them with a view built on the project link before using them in reports.

- Status and entry type are keys in `stock_campaign_field` (`status`, `stockEntryType`), read with `FINAL`. `facility_*` is the sender and `transacting_facility_*` the receiver.
- The marts in `hackathon/ddl/11_inventory_marts.sql` refresh only by hand, and group by the stock record's own campaign number.

## How the `stg_` tables join
Joins checked on one day of data.

| From | To |
| --- | --- |
| `stg_household.client_reference_id` | `stg_household_member.household_client_reference_id` |
| `stg_individual.client_reference_id` | `stg_household_member.individual_client_reference_id` |
| `stg_project_beneficiary.beneficiary_client_reference_id` | `stg_individual.client_reference_id` (SMC) or `stg_household.client_reference_id` (bednet) |
| `stg_project_beneficiary.project_id` | `stg_project.id` |
| `stg_project_task.project_beneficiary_client_reference_id` | `stg_project_beneficiary.client_reference_id` |

- `stg_project.reference_id` holds the campaign number.
- In `stg_stock`, `campaign_number` can be empty: link with `reference_id` = project ID where `reference_id_type` is `PROJECT`.
- Task area: `address_id` to `stg_address.locality_code`. Task date: `client_created_time` (milliseconds). Cycle and dose: `additional_details.fields`.
- The tables are sorted by record ID, so filtering by campaign, date or area is slow at scale. A prepared table sorted by tenant, campaign, date and area would fix that.

## Sample report columns
| Report | Columns |
| --- | --- |
| Children treated (SMC) | LGA, Ward, Health Facility, Community, Username, Task Dates, Product Name, Latitude, Longitude, AdministrationStatus, Cycle, Child Name, Household Head Name, Beneficiary ID (Child), Quantity Administered, Gender, Age, Redose |
| Stock in hand | country, state, lga, ward, healthFacility, userName, nameOfUser; for SPAQ 1 and SPAQ 2: RECEIVED, ADMINISTERED, RETURNED, STOCKINHAND |
| Stock flow | userName, createdTime, eventType, Transaction Type, transactingFacilityType, transactingFacilityName, RecevingFacilityType, facilityName, physicalCount, balesQuantity, waybill_quantity |
| Aggregated distribution (bednet) | Province, District, Municipality, Area Of Responsibility, Hills, Household Distributed, Population Distributed, Bednets Distributed, Household Registered, Population Registered, Bednets Assigned, % Household Distributed, % Population Distributed, % Bednet Distributed |

## Tables

### dm_smc_administered_by_beneficiary
`tenant_id` LowCardinality(String), `campaign_number` LowCardinality(String), `hierarchy_type` LowCardinality(String), `level_one_code` LowCardinality(String), `level_two_code` LowCardinality(String), `level_three_code` LowCardinality(String), `level_four_code` LowCardinality(String), `level_five_code` LowCardinality(String), `level_six_code` LowCardinality(String), `level_seven_code` LowCardinality(String), `level_eight_code` LowCardinality(String), `level_nine_code` LowCardinality(String), `event_date` Date32, `administration_status` LowCardinality(String), `delivered_to` LowCardinality(String), `is_delivered` Bool, `gender` LowCardinality(String), `age` UInt32, `cycle_index` UInt8, `administered_uniq` AggregateFunction(uniqExact, String, UInt8, String, String), `administered_count` UInt64, `task_rows` UInt64, `resource_quantity_sum` Int64

### dm_targets_base
`tenant_id` LowCardinality(String), `campaign_number` LowCardinality(String), `target_type` LowCardinality(String), `hierarchy_type` LowCardinality(String), `level_one_code` LowCardinality(String), `level_two_code` LowCardinality(String), `level_three_code` LowCardinality(String), `level_four_code` LowCardinality(String), `level_five_code` LowCardinality(String), `level_six_code` LowCardinality(String), `level_seven_code` LowCardinality(String), `level_eight_code` LowCardinality(String), `level_nine_code` LowCardinality(String), `node_level` UInt8, `target_population` Int64, `target_per_day` Int64, `start_date` Date, `end_date` Date, `total_days` Int32

### dm_campaign_hierarchy
`tenant_id` LowCardinality(String), `campaign_number` LowCardinality(String), `hierarchy_type` LowCardinality(String), `level_one_code` LowCardinality(String), `level_two_code` LowCardinality(String), `level_three_code` LowCardinality(String), `level_four_code` LowCardinality(String), `level_five_code` LowCardinality(String), `level_six_code` LowCardinality(String), `level_seven_code` LowCardinality(String), `level_eight_code` LowCardinality(String), `level_nine_code` LowCardinality(String), `node_level` UInt8

### boundary_hierarchy_localization_dim
`event_id` UUID, `id` String, `tenant_id` LowCardinality(String), `hierarchy_type` LowCardinality(String), `module` LowCardinality(String), `code` String, `value` String, `locale` LowCardinality(String), `created_by` String, `last_modified_by` String, `created_date` DateTime64(3, 'UTC'), `last_modified_date` DateTime64(3, 'UTC')

### dm_household_registry
`tenant_id` LowCardinality(String), `campaign_number` LowCardinality(String), `hierarchy_type` LowCardinality(String), `level_one_code` LowCardinality(String), `level_two_code` LowCardinality(String), `level_three_code` LowCardinality(String), `level_four_code` LowCardinality(String), `level_five_code` LowCardinality(String), `level_six_code` LowCardinality(String), `level_seven_code` LowCardinality(String), `level_eight_code` LowCardinality(String), `level_nine_code` LowCardinality(String), `household_id` String, `member_count` Int32, `event_date` Date32, `registration_date` Date32, `user_name` LowCardinality(String), `name_of_user` LowCardinality(String), `role` LowCardinality(String), `joined_role` LowCardinality(String), `cycle_index` UInt8, `latitude` Float64, `longitude` Float64, `required_bednets` Int32, `caregiver_consent` LowCardinality(String), `children_count` Int32, `pregnant_women_count` Int32, `location_accuracy` Float64

### dm_stock_transactions
`tenant_id` LowCardinality(String), `campaign_number` LowCardinality(String), `hierarchy_type` LowCardinality(String), `level_one_code` LowCardinality(String), `level_two_code` LowCardinality(String), `level_three_code` LowCardinality(String), `level_four_code` LowCardinality(String), `level_five_code` LowCardinality(String), `level_six_code` LowCardinality(String), `level_seven_code` LowCardinality(String), `level_eight_code` LowCardinality(String), `level_nine_code` LowCardinality(String), `product_name` LowCardinality(String), `facility_id` LowCardinality(String), `facility_name` LowCardinality(String), `facility_type` LowCardinality(String), `transacting_facility_id` LowCardinality(String), `transacting_facility_name` LowCardinality(String), `transacting_facility_type` LowCardinality(String), `event_type` LowCardinality(String), `reason` LowCardinality(String), `stock_entry_type` LowCardinality(String), `stock_status` LowCardinality(String), `has_original_issue` UInt8, `user_name` LowCardinality(String), `role` LowCardinality(String), `joined_role` LowCardinality(String), `task_dates` Date32, `quantity_sum` Int64, `transaction_count` UInt64, `actual_quantity_received` Int64

### dm_stock_balance
`tenant_id` LowCardinality(String), `campaign_number` LowCardinality(String), `hierarchy_type` LowCardinality(String), `level_one_code` LowCardinality(String), `level_two_code` LowCardinality(String), `level_three_code` LowCardinality(String), `level_four_code` LowCardinality(String), `level_five_code` LowCardinality(String), `level_six_code` LowCardinality(String), `level_seven_code` LowCardinality(String), `level_eight_code` LowCardinality(String), `level_nine_code` LowCardinality(String), `product_name` LowCardinality(String), `received_qty` Int64, `dispatched_qty` Int64, `net_on_hand` Int64

### stg_stock
`_ingested_at` DateTime64(3), `event_id` String, `id` String, `client_reference_id` String, `tenant_id` LowCardinality(String), `facility_id` String, `product_variant_id` String, `quantity` Int64, `waybill_number` String, `date_of_entry` Int64, `campaign_number` LowCardinality(String), `reference_id` String, `reference_id_type` LowCardinality(String), `transaction_type` LowCardinality(String), `transaction_reason` LowCardinality(String), `transacting_party_id` String, `transacting_party_type` LowCardinality(String), `sender_type` LowCardinality(String), `sender_id` String, `receiver_type` LowCardinality(String), `receiver_id` String, `additional_details` String, `created_by` String, `created_time` Int64, `last_modified_by` String, `last_modified_time` Int64, `client_created_time` Int64, `client_last_modified_time` Int64, `client_created_by` String, `client_last_modified_by` String, `row_version` Int64, `is_deleted` Bool

### dm_user_sync
`tenant_id` LowCardinality(String), `campaign_number` LowCardinality(String), `hierarchy_type` LowCardinality(String), `level_one_code` LowCardinality(String), `level_two_code` LowCardinality(String), `level_three_code` LowCardinality(String), `level_four_code` LowCardinality(String), `level_five_code` LowCardinality(String), `level_six_code` LowCardinality(String), `level_seven_code` LowCardinality(String), `level_eight_code` LowCardinality(String), `level_nine_code` LowCardinality(String), `role` LowCardinality(String), `joined_role` LowCardinality(String), `task_dates` Date32, `src` LowCardinality(String), `user_id` String, `user_name` String, `name_of_user` String, `records` UInt64

### project_staff_entity
`id` String, `tenant_id` LowCardinality(String), `user_id` LowCardinality(String), `user_name` LowCardinality(String), `name_of_user` LowCardinality(String), `user_address` String, `role` LowCardinality(String), `joined_role` LowCardinality(String), `boundary_code` LowCardinality(String), `is_deleted` Bool, `created_by` String, `created_time` Int64, `task_dates` String, `additional_details` String, `level_one_code` LowCardinality(String), `level_two_code` LowCardinality(String), `level_three_code` LowCardinality(String), `level_four_code` LowCardinality(String), `level_five_code` LowCardinality(String), `level_six_code` LowCardinality(String), `level_seven_code` LowCardinality(String), `level_eight_code` LowCardinality(String), `level_nine_code` LowCardinality(String), `hierarchy_type` LowCardinality(String), `project_id` String, `project_type` LowCardinality(String), `project_type_id` String, `project_name` String, `campaign_number` LowCardinality(String), `campaign_id` LowCardinality(String)

### project_task_entity
`id` String, `task_id` String, `task_type` LowCardinality(String), `status` LowCardinality(String), `tenant_id` LowCardinality(String), `administration_status` LowCardinality(String), `client_reference_id` String, `task_client_reference_id` String, `project_beneficiary_client_reference_id` String, `created_by` String, `last_modified_by` String, `created_time` Int64, `last_modified_time` Int64, `product_variant` String, `product_name` String, `quantity` Int64, `delivered_to` String, `is_delivered` Bool, `delivery_comments` String, `household_id` String, `member_count` Int32, `individual_id` String, `user_name` LowCardinality(String), `name_of_user` LowCardinality(String), `role` LowCardinality(String), `joined_role` LowCardinality(String), `user_address` String, `latitude` Float64, `longitude` Float64, `location_accuracy` Float64, `boundary_code` LowCardinality(String), `geo_point` String, `level_one_code` LowCardinality(String), `level_two_code` LowCardinality(String), `level_three_code` LowCardinality(String), `level_four_code` LowCardinality(String), `level_five_code` LowCardinality(String), `level_six_code` LowCardinality(String), `level_seven_code` LowCardinality(String), `level_eight_code` LowCardinality(String), `level_nine_code` LowCardinality(String), `hierarchy_type` LowCardinality(String), `synced_time_stamp` DateTime64(3, 'UTC'), `synced_date` Date32, `synced_time` Int64, `task_dates` Date32, `additional_details` String, `project_id` String, `project_type` LowCardinality(String), `project_type_id` String, `project_name` String, `campaign_number` LowCardinality(String), `campaign_id` LowCardinality(String)

### project_beneficiary_entity
`id` String, `tenant_id` LowCardinality(String), `project_id` String, `beneficiary_id` String, `beneficiary_client_reference_id` String, `client_reference_id` String, `date_of_registration` Int64, `tag` String, `is_deleted` Bool, `row_version` Int32, `beneficiary_additional_fields` String, `created_by` String, `last_modified_by` String, `created_time` Int64, `last_modified_time` Int64, `client_created_by` String, `client_last_modified_by` String, `client_created_time` Int64, `client_last_modified_time` Int64, `level_one_code` LowCardinality(String), `level_two_code` LowCardinality(String), `level_three_code` LowCardinality(String), `level_four_code` LowCardinality(String), `level_five_code` LowCardinality(String), `level_six_code` LowCardinality(String), `level_seven_code` LowCardinality(String), `level_eight_code` LowCardinality(String), `level_nine_code` LowCardinality(String), `hierarchy_type` LowCardinality(String), `user_name` LowCardinality(String), `name_of_user` LowCardinality(String), `role` LowCardinality(String), `joined_role` LowCardinality(String), `user_address` String, `task_dates` Date32, `synced_date` Date32, `synced_time_stamp` DateTime64(3, 'UTC'), `project_type` LowCardinality(String), `project_type_id` String, `project_name` String, `campaign_number` LowCardinality(String), `campaign_id` LowCardinality(String)

### stg_individual
`_ingested_at` DateTime64(3), `event_id` String, `id` String, `user_id` String, `user_uuid` String, `client_reference_id` String, `individual_id` String, `tenant_id` LowCardinality(String), `given_name` String, `family_name` String, `other_names` String, `date_of_birth` Date32, `gender` LowCardinality(String), `blood_group` LowCardinality(String), `mobile_number` String, `alt_contact_number` String, `email` String, `father_name` String, `husband_name` String, `relationship` LowCardinality(String), `photo` String, `type` LowCardinality(String), `user_name` String, `roles` String, `is_system_user` Bool, `is_system_user_active` Bool, `additional_details` String, `created_by` String, `last_modified_by` String, `created_time` Int64, `last_modified_time` Int64, `client_created_time` Int64, `client_last_modified_time` Int64, `client_created_by` String, `client_last_modified_by` String, `row_version` Int64, `is_deleted` Bool
