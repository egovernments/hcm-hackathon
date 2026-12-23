-- ==========================================================================
-- REPORTING MARTS: HOUSEHOLDS (bednet / ITN campaigns)
--
-- Prepared tables for the agentic reporting layer (hackathon/reporting): the
-- delivery status report, the household distribution report (registration and
-- distribution side by side) and the aggregated distribution report.
-- Draft: not on the server yet.
--
--   rpt_household_registration  one row per registered household
--   rpt_household_distribution  one row per household delivery row (task x product)
--
-- The aggregated distribution report (households, people and nets registered vs
-- distributed, by area) needs no table of its own: group these two by area
-- (example at the end).
--
-- PERSONAL DATA. No names, phone numbers or dates of birth are stored here.
-- The household head is kept as a reference (head_individual_ref); the backend's
-- lookups (reporting/backend/app/lookups.py) read names from stg_individual only
-- for the rows shown. Field users' names are restricted columns.
--
-- RULES copied from the existing marts (12_dashboard_marts.sql,
-- 10_overview_marts.sql), so figures match the dashboards:
--   * Household campaign fields join on the CLIENT version
--     (last_modified_time = client_last_modified_time).
--   * cycle_index: a household's own cycleIndex; if none, its project's
--     cycleIndex, as Kibana does. A delivery takes its project's cycleIndex
--     when successful, else 0: its own cycleIndex is in
--     project_task_campaign_field, which is not read (see NOT HERE).
--   * Bednet deliveries are tasks with delivered_to = 'HOUSEHOLD'.
--
-- BUILD. Static snapshot: built once per campaign; each block deletes that
-- campaign's rows first. Run with the team write account. Every table is
-- named with its database: these tables in unifyhack_workspace (the only
-- database where the account can create tables), the sources in analytics.
--   clickhouse-client --multiquery \
--     --param_tenant=<tenant> --param_root=<root project id> --param_campaign='' \
--     < 18_reporting_household_marts.sql
-- FIRST run 15a_reporting_project_roots.sql for the tenant. --param_root builds
-- one campaign tree (root project and everything under it, as the report service
-- sees it); --param_campaign='<number>' with --param_root='' builds one campaign
-- number. All three parameters must be passed.
--
-- CHECKED on the hackathon server (2026-12-23, dry run, nothing created): every
-- column exists, and each build stays well inside the team account's limits.
--
-- NOT HERE (no confirmed source yet; find the campaign-field keys first):
--   voucher serial number and designated distribution point (delivery status),
--   actual quantity delivered, pregnant women and children counted at
--   distribution, and the lists of codes (household distribution).
--   Net scans (codesScanned, manualCodes, 'scanner') and a delivery's own
--   cycleIndex: they are in project_task_campaign_field, which is sorted by
--   (id, key), so reading it for a campaign scans the whole table, past the
--   300 s limit (filtering by the campaign's task ids does not help). The
--   bednet campaign checked had no net-scan keys at all.
--   Find the keys:
--   SELECT key, count() FROM analytics.household_campaign_field
--   WHERE tenant_id = {tenant:String} AND ({campaign:String} = '' OR campaign_number = {campaign:String}) GROUP BY key;
--   -- for tasks, sample: a short id list is cheap, a tenant or key filter is not
--   SELECT key, count() FROM analytics.project_task_campaign_field
--   WHERE id IN (SELECT id FROM analytics.project_task_entity
--                WHERE tenant_id = {tenant:String} AND ({campaign:String} = '' OR campaign_number = {campaign:String}) LIMIT 1000)
--   GROUP BY key;
-- ==========================================================================


-- --------------------------------------------------------------------------
-- 1. unifyhack_workspace.rpt_household_registration
-- Grain: one household (latest version, not deleted).
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS unifyhack_workspace.rpt_household_registration
(
    tenant_id              LowCardinality(String),
    campaign_number        LowCardinality(String),
    root_project_id        LowCardinality(String) COMMENT 'Root project of the campaign tree: the campaign the report service filters on (its context_id). Campaign numbers alone cannot tell two campaigns apart',
    hierarchy_type         LowCardinality(String),
    level_one_code         LowCardinality(String),
    level_two_code         LowCardinality(String),
    level_three_code       LowCardinality(String),
    level_four_code        LowCardinality(String),
    level_five_code        LowCardinality(String),
    level_six_code         LowCardinality(String),
    level_seven_code       LowCardinality(String),
    level_eight_code       LowCardinality(String),
    level_nine_code        LowCardinality(String),

    household_id           String                  COMMENT 'household_entity.id (server id)',
    household_ref          String                  COMMENT 'household_entity.client_reference_id; tasks and members point to it',
    head_individual_ref    String                  COMMENT 'Restricted. App id of the household head; names come from lookups',
    project_id             String,
    cycle_index            UInt8,

    member_count           Int32,
    children_count         Int32                   COMMENT 'childrenCount campaign field; 0 when absent',
    pregnant_women_count   Int32                   COMMENT 'pregnantWomenCount campaign field; 0 when absent',
    required_bednets       Int32                   COMMENT 'requiredBednets field, else member_count / 2 rounded up (rule to be confirmed, as in dm_household_registry)',

    registration_date      Date32                  COMMENT 'Day of the registration on the device (task_dates)',
    registered_at          DateTime64(3, 'UTC')    COMMENT 'When the household was created on the device',
    synced_at              DateTime64(3, 'UTC')    COMMENT 'When the server first saved it',

    latitude               Float64                 COMMENT 'Restricted',
    longitude              Float64                 COMMENT 'Restricted',
    location_accuracy      Float64,

    user_id                String                  COMMENT 'created_by: the account that saved it; same account as user_name',
    user_name              LowCardinality(String)  COMMENT 'Restricted',
    name_of_user           LowCardinality(String)  COMMENT 'Restricted',
    role                   LowCardinality(String)
)
ENGINE = MergeTree
PARTITION BY tenant_id
ORDER BY (tenant_id, campaign_number, level_two_code, level_three_code, level_four_code, level_five_code, registration_date, household_ref)
COMMENT 'Reporting: one row per registered household. See hackathon/ddl/18_reporting_household_marts.sql';

-- Tables made before root_project_id existed get it here; their old rows are
-- blank until rebuilt.
ALTER TABLE unifyhack_workspace.rpt_household_registration
    ADD COLUMN IF NOT EXISTS root_project_id LowCardinality(String)
    COMMENT 'Root project of the campaign tree: the campaign the report service filters on (its context_id). Campaign numbers alone cannot tell two campaigns apart' AFTER campaign_number;

DELETE FROM unifyhack_workspace.rpt_household_registration
WHERE tenant_id = {tenant:String}
  AND ({campaign:String} = '' OR campaign_number = {campaign:String})
  AND ({root:String} = '' OR root_project_id = {root:String});

INSERT INTO unifyhack_workspace.rpt_household_registration
WITH
build_projects AS (
    -- Projects of the build with their root project (the campaign the report service
    -- filters on), from unifyhack_workspace.rpt_project_roots (15a_reporting_project_roots.sql).
    SELECT project_id, campaign_number AS project_campaign, root_project_id AS project_root
    FROM unifyhack_workspace.rpt_project_roots
    WHERE tenant_id = {tenant:String}
      AND ({root:String} = '' OR root_project_id = {root:String})
),
build_campaigns AS (
    -- Campaign number -> root project, for rows found by campaign number
    -- (households). A number found under two roots is left out.
    SELECT project_campaign AS campaign_number, any(project_root) AS campaign_root
    FROM build_projects
    WHERE project_campaign != ''
    GROUP BY project_campaign
    HAVING uniqExact(project_root) = 1
),
households AS (
    SELECT *
    FROM unifyhack_workspace.rpt_src_household
    WHERE tenant_id = {tenant:String} AND ({campaign:String} = '' OR campaign_number = {campaign:String}) AND NOT is_deleted
      AND ({root:String} = '' OR campaign_number IN (SELECT campaign_number FROM build_campaigns))
),
household_fields AS (
    SELECT
        id,
        last_modified_time,
        toUInt8(anyIf(if(value_type = 'number', value_number, toFloat64OrZero(value_string)), key = 'cycleIndex'))         AS cycle_index,
        toInt32(anyIf(if(value_type = 'number', value_number, toFloat64OrZero(value_string)), key = 'requiredBednets'))    AS required_bednets,
        toInt32(anyIf(if(value_type = 'number', value_number, toFloat64OrZero(value_string)), key = 'childrenCount'))      AS children_count,
        toInt32(anyIf(if(value_type = 'number', value_number, toFloat64OrZero(value_string)), key = 'pregnantWomenCount')) AS pregnant_women_count
    FROM analytics.household_campaign_field FINAL
    WHERE tenant_id = {tenant:String} AND ({campaign:String} = '' OR campaign_number = {campaign:String})
      AND key IN ('cycleIndex', 'requiredBednets', 'childrenCount', 'pregnantWomenCount')
      AND ({root:String} = '' OR campaign_number IN (SELECT campaign_number FROM build_campaigns))
    GROUP BY id, last_modified_time
),
project_cycles AS (
    SELECT project_id,
           toUInt8OrZero(arrayElement(any(JSONExtract(additional_details, 'cycleIndex', 'Array(String)')), 1)) AS cycle_index
    FROM analytics.project_entity FINAL
    WHERE tenant_id = {tenant:String} AND ({campaign:String} = '' OR campaign_number = {campaign:String}) AND project_id != ''
      AND ({root:String} = '' OR project_id IN (SELECT project_id FROM build_projects))
    GROUP BY project_id
),
heads AS (
    SELECT household_client_reference_id AS household_ref,
           any(individual_client_reference_id) AS head_individual_ref
    FROM analytics.household_member_entity FINAL
    WHERE tenant_id = {tenant:String} AND ({campaign:String} = '' OR campaign_number = {campaign:String})
      AND is_head_of_household AND NOT is_deleted AND household_client_reference_id != ''
      AND ({root:String} = '' OR campaign_number IN (SELECT campaign_number FROM build_campaigns))
    GROUP BY household_client_reference_id
)
SELECT
    h.tenant_id,
    h.campaign_number,
    bc.campaign_root AS root_project_id,
    h.hierarchy_type,
    h.level_one_code, h.level_two_code, h.level_three_code,
    h.level_four_code, h.level_five_code, h.level_six_code,
    h.level_seven_code, h.level_eight_code, h.level_nine_code,

    h.id                                                AS household_id,
    h.client_reference_id                               AS household_ref,
    hd.head_individual_ref,
    h.project_id,
    if(f.cycle_index > 0, f.cycle_index, p.cycle_index) AS cycle_index,

    h.member_count,
    f.children_count,
    f.pregnant_women_count,
    toInt32(if(f.required_bednets > 0, f.required_bednets, ceil(h.member_count / 2))) AS required_bednets,

    h.task_dates                                        AS registration_date,
    fromUnixTimestamp64Milli(h.client_created_time, 'UTC') AS registered_at,
    fromUnixTimestamp64Milli(h.created_time, 'UTC')     AS synced_at,

    h.geo_point_lat                                     AS latitude,
    h.geo_point_lon                                     AS longitude,
    h.address_location_accuracy                         AS location_accuracy,

    h.created_by                                        AS user_id,
    h.user_name,
    h.name_of_user,
    h.role
FROM households AS h
LEFT JOIN household_fields AS f
    ON f.id = h.id AND f.last_modified_time = h.client_last_modified_time
LEFT JOIN project_cycles AS p
    ON p.project_id = h.project_id
LEFT JOIN heads AS hd
    ON hd.household_ref = h.client_reference_id
LEFT JOIN build_campaigns AS bc
    ON bc.campaign_number = h.campaign_number;


-- --------------------------------------------------------------------------
-- 2. unifyhack_workspace.rpt_household_distribution
-- Grain: one delivery row of a household task (a task delivering two products
-- has two rows), latest version. All administration statuses, so the delivery
-- status report can show households visited but not served. The task's
-- campaign fields are not read (see NOT HERE).
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS unifyhack_workspace.rpt_household_distribution
(
    tenant_id               LowCardinality(String),
    campaign_number         LowCardinality(String),
    root_project_id         LowCardinality(String) COMMENT 'Root project of the campaign tree: the campaign the report service filters on (its context_id). Campaign numbers alone cannot tell two campaigns apart',
    hierarchy_type          LowCardinality(String),
    level_one_code          LowCardinality(String),
    level_two_code          LowCardinality(String),
    level_three_code        LowCardinality(String),
    level_four_code         LowCardinality(String),
    level_five_code         LowCardinality(String),
    level_six_code          LowCardinality(String),
    level_seven_code        LowCardinality(String),
    level_eight_code        LowCardinality(String),
    level_nine_code         LowCardinality(String),

    task_row_id             String                  COMMENT 'project_task_entity.id',
    household_ref           String                  COMMENT 'Household app id, through project_beneficiary_entity; joins rpt_household_registration.household_ref',
    project_beneficiary_ref String                  COMMENT 'project_task_entity.project_beneficiary_client_reference_id',
    project_id              String,
    cycle_index             UInt8,

    administration_status   LowCardinality(String),
    is_delivered            Bool,
    product_name            LowCardinality(String),
    quantity                Int64                   COMMENT 'Nets given on this row',
    member_count            Int32                   COMMENT 'Household members as recorded on the task',
    delivery_comments       String,

    distribution_date       Date32                  COMMENT 'Day of the delivery on the device (task_dates)',
    distributed_at          DateTime64(3, 'UTC')    COMMENT 'created_time of the task',
    synced_at               DateTime64(3, 'UTC')    COMMENT 'synced_time_stamp of the task',

    latitude                Float64                 COMMENT 'Restricted',
    longitude               Float64                 COMMENT 'Restricted',

    user_id                 String                  COMMENT 'created_by',
    user_name               LowCardinality(String)  COMMENT 'Restricted',
    name_of_user            LowCardinality(String)  COMMENT 'Restricted',
    role                    LowCardinality(String)
)
ENGINE = MergeTree
PARTITION BY tenant_id
ORDER BY (tenant_id, campaign_number, level_two_code, level_three_code, level_four_code, level_five_code, distribution_date, household_ref)
COMMENT 'Reporting: one row per household delivery row (bednets). See hackathon/ddl/18_reporting_household_marts.sql';

-- Tables made before root_project_id existed get it here; their old rows are
-- blank until rebuilt.
ALTER TABLE unifyhack_workspace.rpt_household_distribution
    ADD COLUMN IF NOT EXISTS root_project_id LowCardinality(String)
    COMMENT 'Root project of the campaign tree: the campaign the report service filters on (its context_id). Campaign numbers alone cannot tell two campaigns apart' AFTER campaign_number;

DELETE FROM unifyhack_workspace.rpt_household_distribution
WHERE tenant_id = {tenant:String}
  AND ({campaign:String} = '' OR campaign_number = {campaign:String})
  AND ({root:String} = '' OR root_project_id = {root:String});

INSERT INTO unifyhack_workspace.rpt_household_distribution
WITH
build_projects AS (
    -- Projects of the build with their root project (the campaign the report service
    -- filters on), from unifyhack_workspace.rpt_project_roots (15a_reporting_project_roots.sql).
    SELECT project_id, campaign_number AS project_campaign, root_project_id AS project_root
    FROM unifyhack_workspace.rpt_project_roots
    WHERE tenant_id = {tenant:String}
      AND ({root:String} = '' OR root_project_id = {root:String})
),
tasks AS (
    SELECT *
    FROM unifyhack_workspace.rpt_src_task
    WHERE tenant_id = {tenant:String} AND ({campaign:String} = '' OR campaign_number = {campaign:String})
      AND delivered_to = 'HOUSEHOLD'
      AND ({root:String} = '' OR project_id IN (SELECT project_id FROM build_projects))
),
project_cycles AS (
    SELECT project_id,
           toUInt8OrZero(arrayElement(any(JSONExtract(additional_details, 'cycleIndex', 'Array(String)')), 1)) AS cycle_index
    FROM analytics.project_entity FINAL
    WHERE tenant_id = {tenant:String} AND ({campaign:String} = '' OR campaign_number = {campaign:String}) AND project_id != ''
      AND ({root:String} = '' OR project_id IN (SELECT project_id FROM build_projects))
    GROUP BY project_id
),
beneficiaries AS (
    SELECT client_reference_id, any(beneficiary_client_reference_id) AS household_ref
    FROM analytics.project_beneficiary_entity FINAL
    WHERE tenant_id = {tenant:String} AND ({campaign:String} = '' OR campaign_number = {campaign:String}) AND NOT is_deleted
      AND ({root:String} = '' OR project_id IN (SELECT project_id FROM build_projects))
    GROUP BY client_reference_id
)
SELECT
    t.tenant_id,
    t.campaign_number,
    bp.project_root AS root_project_id,
    t.hierarchy_type,
    t.level_one_code, t.level_two_code, t.level_three_code,
    t.level_four_code, t.level_five_code, t.level_six_code,
    t.level_seven_code, t.level_eight_code, t.level_nine_code,

    t.id                                         AS task_row_id,
    b.household_ref,
    t.project_beneficiary_client_reference_id    AS project_beneficiary_ref,
    t.project_id,
    if(t.administration_status = 'ADMINISTRATION_SUCCESS', p.cycle_index, toUInt8(0)) AS cycle_index,

    t.administration_status,
    t.is_delivered,
    t.product_name,
    toInt64(t.quantity)                          AS quantity,
    t.member_count,
    t.delivery_comments,

    t.task_dates                                 AS distribution_date,
    fromUnixTimestamp64Milli(t.created_time, 'UTC') AS distributed_at,
    t.synced_time_stamp                          AS synced_at,

    t.latitude,
    t.longitude,

    t.created_by                                 AS user_id,
    t.user_name,
    t.name_of_user,
    t.role
FROM tasks AS t
LEFT JOIN project_cycles AS p
    ON p.project_id = t.project_id
LEFT JOIN beneficiaries AS b
    ON b.client_reference_id = t.project_beneficiary_client_reference_id
LEFT JOIN (SELECT project_id AS bp_project, project_root FROM build_projects) AS bp
    ON bp.bp_project = t.project_id;


-- --------------------------------------------------------------------------
-- REPORT QUERIES (examples for the backend)
-- --------------------------------------------------------------------------

-- Aggregated distribution by area (Province .. Hills = level two .. six; check
-- the levels for the hierarchy). Percentages are worked out by the backend.
-- SELECT r.level_two_code, r.level_three_code, r.level_four_code, r.level_five_code, r.level_six_code,
--        r.households_registered, r.people_registered, r.nets_assigned,
--        d.households_distributed, d.people_distributed, d.nets_distributed
-- FROM (
--     SELECT level_two_code, level_three_code, level_four_code, level_five_code, level_six_code,
--            uniqExact(household_ref) AS households_registered, sum(member_count) AS people_registered,
--            sum(required_bednets) AS nets_assigned
--     FROM unifyhack_workspace.rpt_household_registration
--     WHERE tenant_id = {tenant:String} AND ({campaign:String} = '' OR campaign_number = {campaign:String})
--     GROUP BY ALL
-- ) AS r
-- LEFT JOIN (
--     SELECT level_two_code, level_three_code, level_four_code, level_five_code, level_six_code,
--            uniqExact(household_ref) AS households_distributed,
--            sum(member_count) AS people_distributed,  -- to confirm: one value per household, not per product row
--            sum(quantity) AS nets_distributed
--     FROM unifyhack_workspace.rpt_household_distribution
--     WHERE tenant_id = {tenant:String} AND ({campaign:String} = '' OR campaign_number = {campaign:String})
--       AND administration_status = 'ADMINISTRATION_SUCCESS'
--     GROUP BY ALL
-- ) AS d USING (level_two_code, level_three_code, level_four_code, level_five_code, level_six_code);

-- Delivery status: every registered household, delivered or not.
-- SELECT r.*, d.distribution_date, d.quantity, d.administration_status,
--        if(d.household_ref != '', 'Yes', 'No') AS delivered
-- FROM unifyhack_workspace.rpt_household_registration AS r
-- LEFT JOIN (
--     SELECT household_ref, max(distribution_date) AS distribution_date, sum(quantity) AS quantity,
--            any(administration_status) AS administration_status
--     FROM unifyhack_workspace.rpt_household_distribution
--     WHERE tenant_id = {tenant:String} AND ({campaign:String} = '' OR campaign_number = {campaign:String})
--       AND administration_status = 'ADMINISTRATION_SUCCESS'
--     GROUP BY household_ref
-- ) AS d ON d.household_ref = r.household_ref
-- WHERE r.tenant_id = {tenant:String} AND ({campaign:String} = '' OR r.campaign_number = {campaign:String});
