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
--     (last_modified_time = client_last_modified_time); task campaign fields on
--     the server version (last_modified_time = last_modified_time).
--   * cycle_index: the record's cycleIndex; if none, the project's cycleIndex
--     (successful deliveries only for tasks), as Kibana does.
--   * Net scans: codesScanned / manualCodes counts, or a comma-separated
--     'scanner' string where '(manual)' marks a code typed by hand.
--   * Bednet deliveries are tasks with delivered_to = 'HOUSEHOLD'.
--
-- BUILD. Static snapshot: built once per campaign; each block deletes that
-- campaign's rows first. Needs a write account.
--   clickhouse-client --database analytics --multiquery \
--     --param_tenant=<tenant> --param_campaign=<campaign number> \
--     < 18_reporting_household_marts.sql
--
-- NOT TESTED against the server. Column names come from the data dictionary
-- (hackathon/catalog/data_dictionary.sql) and the existing marts.
--
-- NOT HERE (no confirmed source yet; find the campaign-field keys first):
--   voucher serial number and designated distribution point (delivery status),
--   actual quantity delivered, pregnant women and children counted at
--   distribution, and the lists of codes (household distribution).
--   SELECT key, count() FROM household_campaign_field     WHERE tenant_id = {tenant:String} GROUP BY key;
--   SELECT key, count() FROM project_task_campaign_field  WHERE tenant_id = {tenant:String} GROUP BY key;
-- ==========================================================================


-- --------------------------------------------------------------------------
-- 1. rpt_household_registration
-- Grain: one household (latest version, not deleted).
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rpt_household_registration
(
    tenant_id              LowCardinality(String),
    campaign_number        LowCardinality(String),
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

DELETE FROM rpt_household_registration
WHERE tenant_id = {tenant:String} AND campaign_number = {campaign:String};

INSERT INTO rpt_household_registration
WITH
households AS (
    SELECT *
    FROM household_entity FINAL
    WHERE tenant_id = {tenant:String} AND campaign_number = {campaign:String} AND NOT is_deleted
),
household_fields AS (
    SELECT
        id,
        last_modified_time,
        toUInt8(anyIf(if(value_type = 'number', value_number, toFloat64OrZero(value_string)), key = 'cycleIndex'))         AS cycle_index,
        toInt32(anyIf(if(value_type = 'number', value_number, toFloat64OrZero(value_string)), key = 'requiredBednets'))    AS required_bednets,
        toInt32(anyIf(if(value_type = 'number', value_number, toFloat64OrZero(value_string)), key = 'childrenCount'))      AS children_count,
        toInt32(anyIf(if(value_type = 'number', value_number, toFloat64OrZero(value_string)), key = 'pregnantWomenCount')) AS pregnant_women_count
    FROM household_campaign_field FINAL
    WHERE tenant_id = {tenant:String} AND campaign_number = {campaign:String}
      AND key IN ('cycleIndex', 'requiredBednets', 'childrenCount', 'pregnantWomenCount')
    GROUP BY id, last_modified_time
),
project_cycles AS (
    SELECT project_id,
           toUInt8OrZero(arrayElement(any(JSONExtract(additional_details, 'cycleIndex', 'Array(String)')), 1)) AS cycle_index
    FROM project_entity FINAL
    WHERE tenant_id = {tenant:String} AND campaign_number = {campaign:String} AND project_id != ''
    GROUP BY project_id
),
heads AS (
    SELECT household_client_reference_id AS household_ref,
           any(individual_client_reference_id) AS head_individual_ref
    FROM household_member_entity FINAL
    WHERE tenant_id = {tenant:String} AND campaign_number = {campaign:String}
      AND is_head_of_household AND NOT is_deleted AND household_client_reference_id != ''
    GROUP BY household_client_reference_id
)
SELECT
    h.tenant_id,
    h.campaign_number,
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
    ON hd.household_ref = h.client_reference_id;


-- --------------------------------------------------------------------------
-- 2. rpt_household_distribution
-- Grain: one delivery row of a household task (a task delivering two products
-- has two rows), latest version. All administration statuses, so the delivery
-- status report can show households visited but not served.
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rpt_household_distribution
(
    tenant_id               LowCardinality(String),
    campaign_number         LowCardinality(String),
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
    codes_scanned           Int64,
    manual_codes            Int64,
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

DELETE FROM rpt_household_distribution
WHERE tenant_id = {tenant:String} AND campaign_number = {campaign:String};

INSERT INTO rpt_household_distribution
WITH
tasks AS (
    SELECT *
    FROM project_task_entity FINAL
    WHERE tenant_id = {tenant:String} AND campaign_number = {campaign:String}
      AND delivered_to = 'HOUSEHOLD'
),
task_fields AS (
    SELECT
        id,
        last_modified_time,
        arrayFilter(x -> x != '', arrayMap(x -> replaceRegexpAll(x, '^[\\x00-\\x20]+|[\\x00-\\x20]+$', ''),
                                          splitByChar(',', anyIf(value_string, key = 'scanner')))) AS scanner_codes,
        toInt64(maxIf(if(value_type = 'number', value_number, toFloat64OrZero(value_string)), key = 'codesScanned'))
            + toInt64(length(arrayFilter(x -> NOT startsWith(x, '(manual)'), scanner_codes))) AS codes_scanned,
        toInt64(maxIf(if(value_type = 'number', value_number, toFloat64OrZero(value_string)), key = 'manualCodes'))
            + toInt64(length(arrayFilter(x -> startsWith(x, '(manual)'), scanner_codes)))     AS manual_codes,
        toUInt8(anyIf(if(value_type = 'number', value_number, toFloat64OrZero(value_string)), key = 'cycleIndex')) AS cycle_index
    -- No FINAL: the join below matches the task's exact version
    -- (id, last_modified_time), so old versions never match, and max/any per
    -- key ignore exact duplicates of a version. FINAL here would merge the
    -- whole table (about 4 billion rows, sorted by (id, key), not by tenant).
    -- The id list narrows the read to this campaign's household tasks.
    FROM project_task_campaign_field
    WHERE id IN (SELECT id FROM project_task_entity
                 WHERE tenant_id = {tenant:String} AND campaign_number = {campaign:String}
                   AND delivered_to = 'HOUSEHOLD')
      AND tenant_id = {tenant:String} AND campaign_number = {campaign:String}
      AND key IN ('codesScanned', 'manualCodes', 'cycleIndex', 'scanner')
    GROUP BY id, last_modified_time
),
project_cycles AS (
    SELECT project_id,
           toUInt8OrZero(arrayElement(any(JSONExtract(additional_details, 'cycleIndex', 'Array(String)')), 1)) AS cycle_index
    FROM project_entity FINAL
    WHERE tenant_id = {tenant:String} AND campaign_number = {campaign:String} AND project_id != ''
    GROUP BY project_id
),
beneficiaries AS (
    SELECT client_reference_id, any(beneficiary_client_reference_id) AS household_ref
    FROM project_beneficiary_entity FINAL
    WHERE tenant_id = {tenant:String} AND campaign_number = {campaign:String} AND NOT is_deleted
    GROUP BY client_reference_id
)
SELECT
    t.tenant_id,
    t.campaign_number,
    t.hierarchy_type,
    t.level_one_code, t.level_two_code, t.level_three_code,
    t.level_four_code, t.level_five_code, t.level_six_code,
    t.level_seven_code, t.level_eight_code, t.level_nine_code,

    t.id                                         AS task_row_id,
    b.household_ref,
    t.project_beneficiary_client_reference_id    AS project_beneficiary_ref,
    t.project_id,
    if(f.cycle_index > 0, f.cycle_index,
       if(t.administration_status = 'ADMINISTRATION_SUCCESS', p.cycle_index, toUInt8(0))) AS cycle_index,

    t.administration_status,
    t.is_delivered,
    t.product_name,
    toInt64(t.quantity)                          AS quantity,
    t.member_count,
    f.codes_scanned,
    f.manual_codes,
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
LEFT JOIN task_fields AS f
    ON f.id = t.id AND f.last_modified_time = t.last_modified_time
LEFT JOIN project_cycles AS p
    ON p.project_id = t.project_id
LEFT JOIN beneficiaries AS b
    ON b.client_reference_id = t.project_beneficiary_client_reference_id;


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
--     FROM rpt_household_registration
--     WHERE tenant_id = {tenant:String} AND campaign_number = {campaign:String}
--     GROUP BY ALL
-- ) AS r
-- LEFT JOIN (
--     SELECT level_two_code, level_three_code, level_four_code, level_five_code, level_six_code,
--            uniqExact(household_ref) AS households_distributed,
--            sum(member_count) AS people_distributed,  -- to confirm: one value per household, not per product row
--            sum(quantity) AS nets_distributed
--     FROM rpt_household_distribution
--     WHERE tenant_id = {tenant:String} AND campaign_number = {campaign:String}
--       AND administration_status = 'ADMINISTRATION_SUCCESS'
--     GROUP BY ALL
-- ) AS d USING (level_two_code, level_three_code, level_four_code, level_five_code, level_six_code);

-- Delivery status: every registered household, delivered or not.
-- SELECT r.*, d.distribution_date, d.quantity, d.administration_status,
--        if(d.household_ref != '', 'Yes', 'No') AS delivered
-- FROM rpt_household_registration AS r
-- LEFT JOIN (
--     SELECT household_ref, max(distribution_date) AS distribution_date, sum(quantity) AS quantity,
--            any(administration_status) AS administration_status
--     FROM rpt_household_distribution
--     WHERE tenant_id = {tenant:String} AND campaign_number = {campaign:String}
--       AND administration_status = 'ADMINISTRATION_SUCCESS'
--     GROUP BY household_ref
-- ) AS d ON d.household_ref = r.household_ref
-- WHERE r.tenant_id = {tenant:String} AND r.campaign_number = {campaign:String};
