-- ==========================================================================
-- REPORTING MARTS: USERS AND DATA QUALITY
--
-- Prepared tables for the agentic reporting layer (hackathon/reporting): user
-- permissions, the user day-wise distribution report, the unsynced users report
-- and the registration anomalies report. Draft: not on the server yet.
--
--   rpt_users                       one row per user assignment (permissions, user details)
--   rpt_user_daily_activity         one row per user, day, activity, product and area
--   rpt_user_sync_status            one row per assigned user: last sync, last location, device type
--   rpt_registration_minute_counts  one row per user and minute with a household registration
--   rpt_registration_location_cells one row per user and ~5 m square with a household registration
--
-- USER KEY. user_id is created_by (the account that saved the record) in every
-- table here, the same id stock records use for a STAFF holder and the same
-- account as user_name. project_staff_entity.user_id is the same id.
--
-- BUILD. Static snapshot: built once per campaign; each block deletes that
-- campaign's rows first. Build 18_reporting_household_marts.sql is NOT needed
-- first: these read the silver tables. Run with the team write account. Every
-- table is named with its database: these tables in unifyhack_workspace (the
-- only database where the account can create tables), the sources in analytics.
--   clickhouse-client --multiquery \
--     --param_tenant=<tenant> --param_campaign=<campaign number> \
--     < 19_reporting_user_marts.sql
--
-- CHECKED on the hackathon server (2026-12-23, dry run, nothing created): every
-- column exists, and each build stays well inside the team account's limits.
--
-- NOT HERE (no source in the analytics database):
--   bank name and account (user day-wise report): HRMS or payments data.
--   device id, IMEI, model and OS version (unsynced devices report):
--   device_token_entity has only device_type.
-- Because the database is a snapshot, "last synced" means as of the snapshot.
-- ==========================================================================


-- --------------------------------------------------------------------------
-- 1. unifyhack_workspace.rpt_users
-- Grain: one user assignment (user x boundary) in the campaign, not deleted.
-- Area permissions filter on the level codes; role decides what a user may see.
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS unifyhack_workspace.rpt_users
(
    tenant_id          LowCardinality(String),
    campaign_number    LowCardinality(String),
    user_id            String,
    user_name          LowCardinality(String)  COMMENT 'Restricted',
    name_of_user       LowCardinality(String)  COMMENT 'Restricted',
    role               LowCardinality(String),
    boundary_code      LowCardinality(String)  COMMENT 'Boundary the user is assigned to',
    hierarchy_type     LowCardinality(String),
    level_one_code     LowCardinality(String),
    level_two_code     LowCardinality(String),
    level_three_code   LowCardinality(String),
    level_four_code    LowCardinality(String),
    level_five_code    LowCardinality(String),
    level_six_code     LowCardinality(String),
    level_seven_code   LowCardinality(String),
    level_eight_code   LowCardinality(String),
    level_nine_code    LowCardinality(String),
    project_id         String
)
ENGINE = MergeTree
PARTITION BY tenant_id
ORDER BY (tenant_id, campaign_number, user_id, boundary_code)
COMMENT 'Reporting: users assigned to a campaign, with their area. See hackathon/ddl/19_reporting_user_marts.sql';

DELETE FROM unifyhack_workspace.rpt_users
WHERE tenant_id = {tenant:String} AND campaign_number = {campaign:String};

INSERT INTO unifyhack_workspace.rpt_users
SELECT
    tenant_id,
    campaign_number,
    user_id,
    any(user_name)        AS user_name,
    any(name_of_user)     AS name_of_user,
    any(role)             AS role,
    boundary_code,
    any(hierarchy_type)   AS hierarchy_type,
    any(level_one_code)   AS level_one_code,
    any(level_two_code)   AS level_two_code,
    any(level_three_code) AS level_three_code,
    any(level_four_code)  AS level_four_code,
    any(level_five_code)  AS level_five_code,
    any(level_six_code)   AS level_six_code,
    any(level_seven_code) AS level_seven_code,
    any(level_eight_code) AS level_eight_code,
    any(level_nine_code)  AS level_nine_code,
    any(project_id)       AS project_id
FROM analytics.project_staff_entity FINAL
WHERE tenant_id = {tenant:String} AND campaign_number = {campaign:String}
  AND NOT is_deleted AND user_id != ''
GROUP BY tenant_id, campaign_number, user_id, boundary_code;


-- --------------------------------------------------------------------------
-- 2. unifyhack_workspace.rpt_user_daily_activity
-- Grain: user x day x activity x product x boundary path.
--   ADMINISTERED           successful tasks to a person (SMC)
--   NETS_DISTRIBUTED       successful tasks to a household (bednet)
--   HOUSEHOLDS_REGISTERED  households created (not deleted)
-- beneficiaries counts distinct people or households on that row: do not add
-- it up across days for a campaign total (a beneficiary can appear on several).
-- The day-wise report puts days side by side when it runs (Day1 .. DayN, Total).
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS unifyhack_workspace.rpt_user_daily_activity
(
    tenant_id          LowCardinality(String),
    campaign_number    LowCardinality(String),
    user_id            String,
    user_name          LowCardinality(String)  COMMENT 'Restricted',
    name_of_user       LowCardinality(String)  COMMENT 'Restricted',
    activity_date      Date32,
    activity           LowCardinality(String),
    product_name       LowCardinality(String)  COMMENT 'Blank for HOUSEHOLDS_REGISTERED',
    hierarchy_type     LowCardinality(String),
    level_one_code     LowCardinality(String),
    level_two_code     LowCardinality(String),
    level_three_code   LowCardinality(String),
    level_four_code    LowCardinality(String),
    level_five_code    LowCardinality(String),
    level_six_code     LowCardinality(String),
    level_seven_code   LowCardinality(String),
    level_eight_code   LowCardinality(String),
    level_nine_code    LowCardinality(String),
    records            UInt64  COMMENT 'Task rows or households',
    beneficiaries      UInt64  COMMENT 'Distinct people or households on this row',
    quantity           Int64   COMMENT 'Units given; 0 for registrations'
)
ENGINE = MergeTree
PARTITION BY tenant_id
ORDER BY (tenant_id, campaign_number, activity, activity_date, level_two_code, level_three_code, level_four_code, user_id)
COMMENT 'Reporting: work per user per day. See hackathon/ddl/19_reporting_user_marts.sql';

DELETE FROM unifyhack_workspace.rpt_user_daily_activity
WHERE tenant_id = {tenant:String} AND campaign_number = {campaign:String};

INSERT INTO unifyhack_workspace.rpt_user_daily_activity
SELECT
    tenant_id, campaign_number, user_id,
    any(user_name) AS user_name, any(name_of_user) AS name_of_user,
    activity_date, activity, product_name,
    hierarchy_type,
    level_one_code, level_two_code, level_three_code, level_four_code, level_five_code,
    level_six_code, level_seven_code, level_eight_code, level_nine_code,
    toUInt64(count())                AS records,
    toUInt64(uniqExact(beneficiary)) AS beneficiaries,
    toInt64(sum(quantity))           AS quantity
FROM
(
    SELECT
        tenant_id, campaign_number, created_by AS user_id, user_name, name_of_user,
        task_dates AS activity_date,
        if(delivered_to = 'HOUSEHOLD', 'NETS_DISTRIBUTED', 'ADMINISTERED') AS activity,
        product_name,
        hierarchy_type,
        level_one_code, level_two_code, level_three_code, level_four_code, level_five_code,
        level_six_code, level_seven_code, level_eight_code, level_nine_code,
        project_beneficiary_client_reference_id AS beneficiary,
        toInt64(quantity) AS quantity
    FROM analytics.project_task_entity FINAL
    WHERE tenant_id = {tenant:String} AND campaign_number = {campaign:String}
      AND administration_status = 'ADMINISTRATION_SUCCESS'

    UNION ALL

    SELECT
        tenant_id, campaign_number, created_by AS user_id, user_name, name_of_user,
        task_dates AS activity_date,
        'HOUSEHOLDS_REGISTERED' AS activity,
        '' AS product_name,
        hierarchy_type,
        level_one_code, level_two_code, level_three_code, level_four_code, level_five_code,
        level_six_code, level_seven_code, level_eight_code, level_nine_code,
        client_reference_id AS beneficiary,
        toInt64(0) AS quantity
    FROM analytics.household_entity FINAL
    WHERE tenant_id = {tenant:String} AND campaign_number = {campaign:String}
      AND NOT is_deleted
)
GROUP BY
    tenant_id, campaign_number, user_id, activity_date, activity, product_name,
    hierarchy_type,
    level_one_code, level_two_code, level_three_code, level_four_code, level_five_code,
    level_six_code, level_seven_code, level_eight_code, level_nine_code;


-- --------------------------------------------------------------------------
-- 3. unifyhack_workspace.rpt_user_sync_status
-- Grain: one user assigned to the campaign (from project_staff_entity), so users
-- who never synced are included with an empty last_synced_at.
--   last_synced_at     latest server save of any task, household or stock
--                      record the user made in this campaign
--   last_location_*    latest LOCATION_CAPTURE user action
--   device_type        latest registered device (e.g. ANDROID)
-- Area: the user's assigned boundary (first one when several).
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS unifyhack_workspace.rpt_user_sync_status
(
    tenant_id              LowCardinality(String),
    campaign_number        LowCardinality(String),
    user_id                String,
    user_name              LowCardinality(String)  COMMENT 'Restricted',
    name_of_user           LowCardinality(String)  COMMENT 'Restricted',
    role                   LowCardinality(String),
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
    last_synced_at         Nullable(DateTime64(3, 'UTC')),
    last_activity_date     Nullable(Date32),
    records_synced         UInt64,
    last_location_at       Nullable(DateTime64(3, 'UTC')),
    last_latitude          Nullable(Float64)       COMMENT 'Restricted',
    last_longitude         Nullable(Float64)       COMMENT 'Restricted',
    device_type            LowCardinality(String)
)
ENGINE = MergeTree
PARTITION BY tenant_id
ORDER BY (tenant_id, campaign_number, user_id)
COMMENT 'Reporting: last sync, last location and device type per user. As of the snapshot. See hackathon/ddl/19_reporting_user_marts.sql';

DELETE FROM unifyhack_workspace.rpt_user_sync_status
WHERE tenant_id = {tenant:String} AND campaign_number = {campaign:String};

INSERT INTO unifyhack_workspace.rpt_user_sync_status
WITH
staff AS (
    SELECT
        user_id,
        any(user_name) AS user_name, any(name_of_user) AS name_of_user, any(role) AS role,
        any(hierarchy_type) AS hierarchy_type,
        any(level_one_code) AS level_one_code, any(level_two_code) AS level_two_code,
        any(level_three_code) AS level_three_code, any(level_four_code) AS level_four_code,
        any(level_five_code) AS level_five_code, any(level_six_code) AS level_six_code,
        any(level_seven_code) AS level_seven_code, any(level_eight_code) AS level_eight_code,
        any(level_nine_code) AS level_nine_code
    FROM analytics.project_staff_entity FINAL
    WHERE tenant_id = {tenant:String} AND campaign_number = {campaign:String}
      AND NOT is_deleted AND user_id != ''
    GROUP BY user_id
),
synced AS (
    SELECT user_id, max(synced_at) AS last_synced_at, max(activity_date) AS last_activity_date,
           toUInt64(count()) AS records_synced
    FROM
    (
        SELECT created_by AS user_id, synced_time_stamp AS synced_at, task_dates AS activity_date
        FROM analytics.project_task_entity FINAL
        WHERE tenant_id = {tenant:String} AND campaign_number = {campaign:String}
        UNION ALL
        SELECT created_by, fromUnixTimestamp64Milli(last_modified_time, 'UTC'), task_dates
        FROM analytics.household_entity FINAL
        WHERE tenant_id = {tenant:String} AND campaign_number = {campaign:String}
        UNION ALL
        -- stock: linked to the campaign through its project (see 17_reporting_stock_marts.sql)
        SELECT created_by, fromUnixTimestamp64Milli(synced_time, 'UTC'), task_dates
        FROM analytics.stock_entity FINAL
        WHERE tenant_id = {tenant:String}
          AND project_id IN (SELECT project_id FROM analytics.project_entity
                             WHERE tenant_id = {tenant:String} AND campaign_number = {campaign:String})
    )
    GROUP BY user_id
),
locations AS (
    SELECT created_by AS user_id,
           max(client_created_time)                       AS last_time,
           argMax(latitude,  client_created_time)         AS last_latitude,
           argMax(longitude, client_created_time)         AS last_longitude
    FROM analytics.user_action_entity FINAL
    WHERE tenant_id = {tenant:String} AND campaign_number = {campaign:String}
      AND action = 'LOCATION_CAPTURE' AND NOT (latitude = 0 AND longitude = 0)
    GROUP BY user_id
),
devices AS (
    SELECT user_id, argMax(device_type, last_modified_time) AS device_type
    FROM analytics.device_token_entity FINAL
    WHERE tenant_id = {tenant:String} AND user_id IN (SELECT user_id FROM staff)
    GROUP BY user_id
)
SELECT
    {tenant:String}   AS tenant_id,
    {campaign:String} AS campaign_number,
    s.user_id, s.user_name, s.name_of_user, s.role, s.hierarchy_type,
    s.level_one_code, s.level_two_code, s.level_three_code, s.level_four_code, s.level_five_code,
    s.level_six_code, s.level_seven_code, s.level_eight_code, s.level_nine_code,
    y.last_synced_at,
    y.last_activity_date,
    ifNull(y.records_synced, 0) AS records_synced,
    -- join_use_nulls = 1: a user with no match gets NULL here, not 0 or ''
    fromUnixTimestamp64Milli(l.last_time, 'UTC') AS last_location_at,
    l.last_latitude,
    l.last_longitude,
    ifNull(d.device_type, '') AS device_type
FROM staff AS s
LEFT JOIN synced    AS y ON y.user_id = s.user_id
LEFT JOIN locations AS l ON l.user_id = s.user_id
LEFT JOIN devices   AS d ON d.user_id = s.user_id
SETTINGS join_use_nulls = 1;


-- --------------------------------------------------------------------------
-- 4. unifyhack_workspace.rpt_registration_minute_counts
-- Grain: user x minute (device clock) with at least one household registered.
-- Thresholds are applied when the report runs (the anomalies report uses 3 or
-- more in a minute). dm_suspected_fraud is different: it counts successful
-- administrations and keeps only minutes with 4 or more.
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS unifyhack_workspace.rpt_registration_minute_counts
(
    tenant_id          LowCardinality(String),
    campaign_number    LowCardinality(String),
    user_id            String,
    user_name          LowCardinality(String)  COMMENT 'Restricted',
    minute             DateTime('UTC')         COMMENT 'Device-clock minute (client_created_time)',
    hierarchy_type     LowCardinality(String),
    level_one_code     LowCardinality(String),
    level_two_code     LowCardinality(String),
    level_three_code   LowCardinality(String),
    level_four_code    LowCardinality(String),
    level_five_code    LowCardinality(String),
    level_six_code     LowCardinality(String),
    households         UInt64
)
ENGINE = MergeTree
PARTITION BY tenant_id
ORDER BY (tenant_id, campaign_number, user_id, minute)
COMMENT 'Reporting: household registrations per user per minute. See hackathon/ddl/19_reporting_user_marts.sql';

DELETE FROM unifyhack_workspace.rpt_registration_minute_counts
WHERE tenant_id = {tenant:String} AND campaign_number = {campaign:String};

INSERT INTO unifyhack_workspace.rpt_registration_minute_counts
SELECT
    tenant_id, campaign_number,
    created_by AS user_id,
    any(user_name) AS user_name,
    toStartOfMinute(fromUnixTimestamp64Milli(client_created_time, 'UTC')) AS minute,
    any(hierarchy_type) AS hierarchy_type,
    any(level_one_code) AS level_one_code, any(level_two_code) AS level_two_code,
    any(level_three_code) AS level_three_code, any(level_four_code) AS level_four_code,
    any(level_five_code) AS level_five_code, any(level_six_code) AS level_six_code,
    toUInt64(count()) AS households
FROM analytics.household_entity FINAL
WHERE tenant_id = {tenant:String} AND campaign_number = {campaign:String}
  AND NOT is_deleted AND client_created_time > 0
GROUP BY tenant_id, campaign_number, user_id, minute;


-- --------------------------------------------------------------------------
-- 5. unifyhack_workspace.rpt_registration_location_cells
-- Grain: user x square of about 5 m x 5 m holding at least one household
-- registration. Many households in one small square suggests registrations
-- made without visiting.
-- The square is about 0.000045 degrees of latitude (5 m) by 5 m of longitude
-- at that latitude. Points near a square's edge fall in different squares, so
-- this undercounts a little against a true 5 m radius; accept that for a
-- first version. Points at (0, 0) are left out.
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS unifyhack_workspace.rpt_registration_location_cells
(
    tenant_id          LowCardinality(String),
    campaign_number    LowCardinality(String),
    user_id            String,
    user_name          LowCardinality(String)  COMMENT 'Restricted',
    cell_lat           Int64                   COMMENT 'Square index along latitude',
    cell_lon           Int64                   COMMENT 'Square index along longitude',
    centre_latitude    Float64                 COMMENT 'Restricted. Average of the points in the square',
    centre_longitude   Float64                 COMMENT 'Restricted',
    level_two_code     LowCardinality(String),
    level_three_code   LowCardinality(String),
    level_four_code    LowCardinality(String),
    level_five_code    LowCardinality(String),
    level_six_code     LowCardinality(String),
    households         UInt64
)
ENGINE = MergeTree
PARTITION BY tenant_id
ORDER BY (tenant_id, campaign_number, user_id, cell_lat, cell_lon)
COMMENT 'Reporting: household registrations per user per 5 m square. See hackathon/ddl/19_reporting_user_marts.sql';

DELETE FROM unifyhack_workspace.rpt_registration_location_cells
WHERE tenant_id = {tenant:String} AND campaign_number = {campaign:String};

INSERT INTO unifyhack_workspace.rpt_registration_location_cells
SELECT
    tenant_id, campaign_number,
    created_by AS user_id,
    any(user_name) AS user_name,
    toInt64(floor(geo_point_lat / 0.000045)) AS cell_lat,
    toInt64(floor(geo_point_lon * cos(radians(geo_point_lat)) / 0.000045)) AS cell_lon,
    avg(geo_point_lat) AS centre_latitude,
    avg(geo_point_lon) AS centre_longitude,
    any(level_two_code) AS level_two_code, any(level_three_code) AS level_three_code,
    any(level_four_code) AS level_four_code, any(level_five_code) AS level_five_code,
    any(level_six_code) AS level_six_code,
    toUInt64(count()) AS households
FROM analytics.household_entity FINAL
WHERE tenant_id = {tenant:String} AND campaign_number = {campaign:String}
  AND NOT is_deleted AND NOT (geo_point_lat = 0 AND geo_point_lon = 0)
GROUP BY tenant_id, campaign_number, user_id, cell_lat, cell_lon;


-- --------------------------------------------------------------------------
-- REPORT QUERIES (examples for the backend)
-- --------------------------------------------------------------------------

-- Registration anomalies, one row per user. {burst} = 3 households in a minute;
-- {cluster} = squares with at least this many households count as a cluster
-- (to agree with the team).
-- SELECT m.user_id, m.user_name, m.level_two_code, m.level_five_code, m.level_six_code,
--        m.max_per_minute, m.burst_minutes, m.burst_times, m.total, c.max_in_square,
--        round(100 * c.in_clusters / m.total, 1) AS cluster_percent, c.busiest_square
-- FROM (
--     SELECT user_id, any(user_name) AS user_name, any(level_two_code) AS level_two_code,
--            any(level_five_code) AS level_five_code, any(level_six_code) AS level_six_code,
--            max(households) AS max_per_minute, countIf(households >= {burst:UInt32}) AS burst_minutes,
--            groupArrayIf(minute, households >= {burst:UInt32}) AS burst_times, sum(households) AS total
--     FROM unifyhack_workspace.rpt_registration_minute_counts
--     WHERE tenant_id = {tenant:String} AND campaign_number = {campaign:String}
--     GROUP BY user_id
-- ) AS m
-- LEFT JOIN (
--     SELECT user_id, max(households) AS max_in_square,
--            sumIf(households, households >= {cluster:UInt32}) AS in_clusters,
--            argMax((centre_latitude, centre_longitude), households) AS busiest_square
--     FROM unifyhack_workspace.rpt_registration_location_cells
--     WHERE tenant_id = {tenant:String} AND campaign_number = {campaign:String}
--     GROUP BY user_id
-- ) AS c USING (user_id);

-- Users not synced since a given time (as of the snapshot).
-- SELECT role, name_of_user, user_name, last_synced_at, last_latitude, last_longitude,
--        level_two_code, level_three_code, level_four_code, device_type
-- FROM unifyhack_workspace.rpt_user_sync_status
-- WHERE tenant_id = {tenant:String} AND campaign_number = {campaign:String}
--   AND (last_synced_at IS NULL OR last_synced_at < {since:DateTime64(3)});
