-- ==========================================================================
-- REPORTING MARTS: STOCK
--
-- Prepared tables for the agentic reporting layer (hackathon/reporting): the
-- stock flow report and SPAQ stock in hand. Draft: not on the server yet.
--
--   rpt_stock_movements      one row per stock record, linked to its campaign
--                            through its project
--   rpt_stock_holder_totals  one row per holder (health facility, warehouse or
--                            user) and product: received, issued, returned,
--                            lost, in transit
--   rpt_user_administered    one row per user and product: quantity given in
--                            successful administrations
--
-- WHY. The backend (reporting/backend/app/stock.py) works these out on every
-- request from stock_entity + stock_campaign_field + project_entity. These
-- tables hold the same results once, so a report reads a few thousand rows
-- instead of the silver tables. The rules below are copied from stock.py; if
-- one changes, change both.
--
-- RULES (from hackathon/reporting/plan/data-context.md):
--   * A stock record can carry another campaign number than its project's. Link
--     it to the campaign through project_id; never filter stock_entity by its
--     own campaign_number. campaign_number in these tables is the PROJECT's.
--   * project_entity has one row per target type: use IN, never a plain join.
--   * Status and entry type are keys in stock_campaign_field (status,
--     stockEntryType). facility_* is the sender on a DISPATCHED record.
--   * Stock in hand is NOT stored. Its formula is still to be confirmed and
--     lives in stock.py only. The backend currently uses:
--       user:      received - returned_out + returned_in - issued - administered - lost
--       facility:  received + returned_in - returned_out - issued - lost
--
-- BUILD. The database is a static snapshot, so these tables are built once per
-- campaign instead of refreshed. Each block first deletes that campaign's rows,
-- so a re-run replaces them. Run in order, with the team write account. Every
-- table is named with its database: these tables in unifyhack_workspace (the
-- only database where the account can create tables), the sources in analytics.
--   clickhouse-client --multiquery \
--     --param_tenant=<tenant> --param_root=<root project id> --param_campaign='' \
--     < 17_reporting_stock_marts.sql
-- FIRST run 15a_reporting_project_roots.sql for the tenant. --param_root builds
-- one campaign tree (root project and everything under it, as the report service
-- sees it); --param_campaign='<number>' with --param_root='' builds one campaign
-- number. All three parameters must be passed.
--
-- CHECKED on the hackathon server (2026-12-23, dry run, nothing created): every
-- column exists, and each build stays well inside the team account's limits.
--
-- NOT HERE (no confirmed source column yet): bales quantity and waybill
-- quantity of the stock flow report. Find their stock_campaign_field keys with
--   SELECT key, count() FROM analytics.stock_campaign_field
--   WHERE tenant_id = {tenant:String} GROUP BY key
-- and add them to rpt_stock_movements.
-- ==========================================================================


-- --------------------------------------------------------------------------
-- 1. unifyhack_workspace.rpt_stock_movements
-- Grain: one stock record (latest version). All event types, products and
-- statuses, including rejected and in-transit records.
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS unifyhack_workspace.rpt_stock_movements
(
    tenant_id                LowCardinality(String),
    campaign_number          LowCardinality(String)  COMMENT 'Campaign of the record''s project, not the record''s own campaign_number',
    root_project_id          LowCardinality(String) COMMENT 'Root project of the campaign tree: the campaign the report service filters on (its context_id). Campaign numbers alone cannot tell two campaigns apart',
    hierarchy_type           LowCardinality(String),
    level_one_code           LowCardinality(String),
    level_two_code           LowCardinality(String),
    level_three_code         LowCardinality(String),
    level_four_code          LowCardinality(String),
    level_five_code          LowCardinality(String),
    level_six_code           LowCardinality(String),
    level_seven_code         LowCardinality(String),
    level_eight_code         LowCardinality(String),
    level_nine_code          LowCardinality(String),

    record_id                String                  COMMENT 'stock_entity.id',
    project_id               String,
    record_date              Date32                  COMMENT 'Day of the activity on the device (task_dates)',
    created_at               DateTime64(3, 'UTC')    COMMENT 'When the record was created on the device',
    synced_at                DateTime64(3, 'UTC')    COMMENT 'When the server last saved the record',
    cycle_index              UInt8                   COMMENT 'cycleIndex campaign field; 0 when absent',

    event_type               LowCardinality(String)  COMMENT 'RECEIVED or DISPATCHED, as stored',
    entry_type               LowCardinality(String)  COMMENT 'stockEntryType campaign field, e.g. ISSUED or RETURNED',
    status                   LowCardinality(String)  COMMENT 'status campaign field, e.g. ACCEPTED, IN_TRANSIT, REJECTED',
    reason                   LowCardinality(String),
    product_name             LowCardinality(String),
    quantity                 Int64                   COMMENT 'physical_count',
    waybill_number           String,

    -- Sender and receiver, whatever the event type. On a DISPATCHED record
    -- facility_* is the sender; on a RECEIVED record it is the receiver.
    sender_id                LowCardinality(String),
    sender_name              LowCardinality(String)  COMMENT 'Restricted when sender_type is STAFF: it is a person',
    sender_type              LowCardinality(String),
    receiver_id              LowCardinality(String),
    receiver_name            LowCardinality(String)  COMMENT 'Restricted when receiver_type is STAFF: it is a person',
    receiver_type            LowCardinality(String),

    user_id                  String                  COMMENT 'created_by: user who recorded it on the device',
    user_name                LowCardinality(String)  COMMENT 'Restricted',
    name_of_user             LowCardinality(String)  COMMENT 'Restricted',
    role                     LowCardinality(String)
)
ENGINE = MergeTree
PARTITION BY tenant_id
ORDER BY (tenant_id, campaign_number, record_date, level_two_code, level_three_code, level_four_code, record_id)
COMMENT 'Reporting: one row per stock record, campaign taken from its project. See hackathon/ddl/17_reporting_stock_marts.sql';

-- Tables made before root_project_id existed get it here; their old rows are
-- blank until rebuilt.
ALTER TABLE unifyhack_workspace.rpt_stock_movements
    ADD COLUMN IF NOT EXISTS root_project_id LowCardinality(String)
    COMMENT 'Root project of the campaign tree: the campaign the report service filters on (its context_id). Campaign numbers alone cannot tell two campaigns apart' AFTER campaign_number;

DELETE FROM unifyhack_workspace.rpt_stock_movements
WHERE tenant_id = {tenant:String}
  AND ({campaign:String} = '' OR campaign_number = {campaign:String})
  AND ({root:String} = '' OR root_project_id = {root:String});

INSERT INTO unifyhack_workspace.rpt_stock_movements
WITH
build_projects AS (
    -- Projects of the build with their root project (the campaign the report service
    -- filters on), from unifyhack_workspace.rpt_project_roots (15a_reporting_project_roots.sql).
    SELECT project_id, campaign_number AS project_campaign, root_project_id AS project_root
    FROM unifyhack_workspace.rpt_project_roots
    WHERE tenant_id = {tenant:String}
      AND ({root:String} = '' OR root_project_id = {root:String})
),
campaign_projects AS (
    -- One row per project of the build: the campaign asked for, else the project's own.
    SELECT
        p.project_id                                                              AS project_id,
        if({campaign:String} != '', {campaign:String}, any(p.campaign_number))    AS project_campaign,
        any(b.project_root)                                                       AS project_root
    FROM analytics.project_entity AS p
    LEFT JOIN build_projects AS b ON b.project_id = p.project_id
    WHERE p.tenant_id = {tenant:String} AND p.project_id != ''
      AND ({campaign:String} = '' OR p.campaign_number = {campaign:String})
      AND ({root:String} = '' OR p.project_id IN (SELECT project_id FROM build_projects))
    GROUP BY p.project_id
),
campaign_records AS (
    SELECT id
    FROM analytics.stock_entity
    WHERE tenant_id = {tenant:String} AND project_id IN (SELECT project_id FROM campaign_projects)
),
fields AS (
    SELECT
        id,
        anyIf(value_string, key = 'status')         AS status,
        anyIf(value_string, key = 'stockEntryType') AS entry_type,
        toUInt8(anyIf(if(value_type = 'number', value_number, toFloat64OrZero(value_string)), key = 'cycleIndex')) AS cycle_index
    FROM analytics.stock_campaign_field FINAL
    WHERE tenant_id = {tenant:String}
      AND key IN ('status', 'stockEntryType', 'cycleIndex')
      AND id IN (SELECT id FROM campaign_records)
    GROUP BY id
)
SELECT
    s.tenant_id,
    cp.project_campaign                                 AS campaign_number,
    cp.project_root                                     AS root_project_id,
    s.hierarchy_type,
    s.level_one_code, s.level_two_code, s.level_three_code,
    s.level_four_code, s.level_five_code, s.level_six_code,
    s.level_seven_code, s.level_eight_code, s.level_nine_code,

    s.id                                                AS record_id,
    s.project_id,
    s.task_dates                                        AS record_date,
    fromUnixTimestamp64Milli(s.created_time, 'UTC')     AS created_at,
    fromUnixTimestamp64Milli(s.synced_time, 'UTC')      AS synced_at,
    f.cycle_index,

    s.event_type,
    f.entry_type,
    f.status,
    s.reason,
    s.product_name,
    toInt64(s.physical_count)                           AS quantity,
    s.waybill_number,

    if(s.event_type != 'RECEIVED', s.facility_id,   s.transacting_facility_id)   AS sender_id,
    if(s.event_type != 'RECEIVED', s.facility_name, s.transacting_facility_name) AS sender_name,
    if(s.event_type != 'RECEIVED', s.facility_type, s.transacting_facility_type) AS sender_type,
    if(s.event_type != 'RECEIVED', s.transacting_facility_id,   s.facility_id)   AS receiver_id,
    if(s.event_type != 'RECEIVED', s.transacting_facility_name, s.facility_name) AS receiver_name,
    if(s.event_type != 'RECEIVED', s.transacting_facility_type, s.facility_type) AS receiver_type,

    s.created_by                                        AS user_id,
    s.user_name,
    s.name_of_user,
    s.role
FROM unifyhack_workspace.rpt_src_stock AS s
INNER JOIN campaign_projects AS cp ON cp.project_id = s.project_id
LEFT JOIN fields AS f ON f.id = s.id
WHERE s.tenant_id = {tenant:String};


-- --------------------------------------------------------------------------
-- 2. unifyhack_workspace.rpt_stock_holder_totals
-- Grain: one holder (facility_id / user id) and product, whole campaign to date.
-- Built from unifyhack_workspace.rpt_stock_movements, so build that first.
--
-- Same counting as stock.py flow_sql():
--   * Records with an entry type: only DISPATCHED ones are read, each seen from
--     both ends, as 'out' for the sender and 'in' for the receiver.
--   * Older records have no entry type and no status. Each counts once, for the
--     holder who made it: RECEIVED = received (reason RETURNED = returned_in),
--     DISPATCHED = issued (lost or damaged = lost). They cannot give
--     returned_out or in_transit.
--   * The report service counts the same way from rpt_stock_movements
--     (StockTotalsBuilder); if one changes, change both.
--   * received     in,  ISSUED,   ACCEPTED,      not lost
--     issued       out, ISSUED,   not REJECTED,  not lost
--     returned_in  in,  RETURNED, ACCEPTED
--     returned_out out, RETURNED, not REJECTED
--     lost         out, not REJECTED, reason lost or damaged
--     in_transit   in,  IN_TRANSIT, not lost (in nobody's balance)
--   * Area codes prefer the records the holder sent: their area is the
--     holder's own.
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS unifyhack_workspace.rpt_stock_holder_totals
(
    tenant_id          LowCardinality(String),
    campaign_number    LowCardinality(String),
    root_project_id    LowCardinality(String) COMMENT 'Root project of the campaign tree: the campaign the report service filters on (its context_id). Campaign numbers alone cannot tell two campaigns apart',
    holder_id          LowCardinality(String)  COMMENT 'Facility id, or the user id when holder_type is STAFF',
    holder_type        LowCardinality(String)  COMMENT 'e.g. Health Facility, WAREHOUSE, STAFF, as stored',
    holder_name        LowCardinality(String)  COMMENT 'Restricted when holder_type is STAFF',
    supplier_name      LowCardinality(String)  COMMENT 'A health facility that sent stock to this holder; the user''s facility in the user report',
    product_name       LowCardinality(String),

    level_one_code     LowCardinality(String),
    level_two_code     LowCardinality(String),
    level_three_code   LowCardinality(String),
    level_four_code    LowCardinality(String),
    level_five_code    LowCardinality(String),
    level_six_code     LowCardinality(String),
    level_seven_code   LowCardinality(String),
    level_eight_code   LowCardinality(String),
    level_nine_code    LowCardinality(String),

    received           Int64,
    issued             Int64,
    returned_in        Int64  COMMENT 'Returns this holder accepted from others',
    returned_out       Int64  COMMENT 'Returns this holder sent back',
    lost               Int64  COMMENT 'Lost or damaged, in transit or in storage',
    in_transit         Int64  COMMENT 'Sent to this holder and not yet accepted',
    records            UInt64
)
ENGINE = MergeTree
PARTITION BY tenant_id
ORDER BY (tenant_id, campaign_number, holder_type, product_name, holder_id)
COMMENT 'Reporting: stock totals per holder and product, whole campaign. Stock in hand is worked out by the backend. See hackathon/ddl/17_reporting_stock_marts.sql';

-- Tables made before root_project_id existed get it here; their old rows are
-- blank until rebuilt.
ALTER TABLE unifyhack_workspace.rpt_stock_holder_totals
    ADD COLUMN IF NOT EXISTS root_project_id LowCardinality(String)
    COMMENT 'Root project of the campaign tree: the campaign the report service filters on (its context_id). Campaign numbers alone cannot tell two campaigns apart' AFTER campaign_number;

DELETE FROM unifyhack_workspace.rpt_stock_holder_totals
WHERE tenant_id = {tenant:String}
  AND ({campaign:String} = '' OR campaign_number = {campaign:String})
  AND ({root:String} = '' OR root_project_id = {root:String});

INSERT INTO unifyhack_workspace.rpt_stock_holder_totals
WITH
build_projects AS (
    -- Projects of the build with their root project (the campaign the report service
    -- filters on), from unifyhack_workspace.rpt_project_roots (15a_reporting_project_roots.sql).
    SELECT project_id, campaign_number AS project_campaign, root_project_id AS project_root
    FROM unifyhack_workspace.rpt_project_roots
    WHERE tenant_id = {tenant:String}
      AND ({root:String} = '' OR root_project_id = {root:String})
),
roots AS (
    -- Campaign number of each root project: the label of a whole tree's totals.
    SELECT project_id AS root_id, project_campaign AS root_campaign
    FROM build_projects
    WHERE project_id = project_root
)
SELECT
    tenant_id,
    if({campaign:String} != '', {campaign:String}, any(root_campaign)) AS campaign_number,
    root_project_id,
    side.1                                   AS holder_id,
    side.3                                   AS holder_type,
    any(side.2)                              AS holder_name,
    anyIf(side.5, direction = 'in' AND side.4 = 'Health Facility') AS supplier_name,
    product_name,

    argMaxIf(level_one_code, direction = 'out' OR entry_type = '', level_one_code   != '') AS level_one_code,
    argMaxIf(level_two_code, direction = 'out' OR entry_type = '', level_two_code   != '') AS level_two_code,
    argMaxIf(level_three_code, direction = 'out' OR entry_type = '', level_three_code != '') AS level_three_code,
    argMaxIf(level_four_code, direction = 'out' OR entry_type = '', level_four_code  != '') AS level_four_code,
    argMaxIf(level_five_code, direction = 'out' OR entry_type = '', level_five_code  != '') AS level_five_code,
    argMaxIf(level_six_code, direction = 'out' OR entry_type = '', level_six_code   != '') AS level_six_code,
    argMaxIf(level_seven_code, direction = 'out' OR entry_type = '', level_seven_code != '') AS level_seven_code,
    argMaxIf(level_eight_code, direction = 'out' OR entry_type = '', level_eight_code != '') AS level_eight_code,
    argMaxIf(level_nine_code, direction = 'out' OR entry_type = '', level_nine_code  != '') AS level_nine_code,

    sumIf(quantity, direction = 'in'  AND NOT is_lost AND (entry_type = 'ISSUED' AND status = 'ACCEPTED' OR entry_type = '' AND reason != 'RETURNED')) AS received,
    sumIf(quantity, direction = 'out' AND NOT is_lost AND (entry_type = 'ISSUED' AND status != 'REJECTED' OR entry_type = '')) AS issued,
    sumIf(quantity, direction = 'in'  AND (entry_type = 'RETURNED' AND status = 'ACCEPTED' OR entry_type = '' AND reason = 'RETURNED')) AS returned_in,
    sumIf(quantity, direction = 'out' AND entry_type = 'RETURNED' AND status != 'REJECTED')                 AS returned_out,
    sumIf(quantity, direction = 'out' AND status != 'REJECTED' AND is_lost)                                 AS lost,
    sumIf(quantity, direction = 'in'  AND status = 'IN_TRANSIT' AND NOT is_lost)                            AS in_transit,
    toUInt64(count())                                                                                       AS records
FROM
(
    SELECT
        tenant_id, root_project_id, r.root_campaign AS root_campaign, product_name, quantity, entry_type, status, event_type, reason,
        reason IN ('LOST_IN_TRANSIT', 'LOST_IN_STORAGE', 'DAMAGED_IN_TRANSIT', 'DAMAGED_IN_STORAGE') AS is_lost,
        level_one_code, level_two_code, level_three_code, level_four_code, level_five_code,
        level_six_code, level_seven_code, level_eight_code, level_nine_code,
        -- (id, name, own type, other party's type, other party's name, direction)
        arrayJoin([
            (sender_id,   sender_name,   sender_type,   receiver_type, receiver_name, 'out'),
            (receiver_id, receiver_name, receiver_type, sender_type,   sender_name,   'in')
        ]) AS side,
        side.6 AS direction
    FROM unifyhack_workspace.rpt_stock_movements AS m
    LEFT JOIN roots AS r ON r.root_id = m.root_project_id
    WHERE tenant_id = {tenant:String}
      AND ({campaign:String} = '' OR campaign_number = {campaign:String})
      AND ({root:String} = '' OR root_project_id = {root:String})
)
WHERE side.1 != ''
  AND if(direction = 'out', event_type = 'DISPATCHED', (entry_type = '') = (event_type = 'RECEIVED'))
GROUP BY tenant_id, root_project_id, holder_id, holder_type, product_name;


-- --------------------------------------------------------------------------
-- 3. unifyhack_workspace.rpt_user_administered
-- Grain: one user (created_by) and product, whole campaign to date.
-- Same as stock.py USED_SQL: successful administrations only. created_by is the
-- id stock records use for a STAFF holder, so join on
--   unifyhack_workspace.rpt_stock_holder_totals.holder_id = unifyhack_workspace.rpt_user_administered.user_id
--   AND holder_type = 'STAFF' AND product_name matches.
-- Assumed, not confirmed: one unit of quantity is one unit of stock.
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS unifyhack_workspace.rpt_user_administered
(
    tenant_id          LowCardinality(String),
    campaign_number    LowCardinality(String),
    root_project_id    LowCardinality(String) COMMENT 'Root project of the campaign tree: the campaign the report service filters on (its context_id). Campaign numbers alone cannot tell two campaigns apart',
    user_id            String                  COMMENT 'project_task_entity.created_by',
    product_name       LowCardinality(String),
    user_name          LowCardinality(String)  COMMENT 'Restricted',
    name_of_user       LowCardinality(String)  COMMENT 'Restricted',
    administered       Int64                   COMMENT 'Sum of quantity, successful administrations',
    task_rows          UInt64
)
ENGINE = MergeTree
PARTITION BY tenant_id
ORDER BY (tenant_id, campaign_number, product_name, user_id)
COMMENT 'Reporting: quantity administered per user and product, whole campaign. See hackathon/ddl/17_reporting_stock_marts.sql';

-- Tables made before root_project_id existed get it here; their old rows are
-- blank until rebuilt.
ALTER TABLE unifyhack_workspace.rpt_user_administered
    ADD COLUMN IF NOT EXISTS root_project_id LowCardinality(String)
    COMMENT 'Root project of the campaign tree: the campaign the report service filters on (its context_id). Campaign numbers alone cannot tell two campaigns apart' AFTER campaign_number;

DELETE FROM unifyhack_workspace.rpt_user_administered
WHERE tenant_id = {tenant:String}
  AND ({campaign:String} = '' OR campaign_number = {campaign:String})
  AND ({root:String} = '' OR root_project_id = {root:String});

INSERT INTO unifyhack_workspace.rpt_user_administered
WITH
build_projects AS (
    -- Projects of the build with their root project (the campaign the report service
    -- filters on), from unifyhack_workspace.rpt_project_roots (15a_reporting_project_roots.sql).
    SELECT project_id, campaign_number AS project_campaign, root_project_id AS project_root
    FROM unifyhack_workspace.rpt_project_roots
    WHERE tenant_id = {tenant:String}
      AND ({root:String} = '' OR root_project_id = {root:String})
),
roots AS (
    -- Campaign number of each root project: the label of a whole tree's totals.
    SELECT project_id AS root_id, project_campaign AS root_campaign
    FROM build_projects
    WHERE project_id = project_root
)
SELECT
    tenant_id,
    if({campaign:String} != '', {campaign:String}, any(r.root_campaign)) AS campaign_number,
    ifNull(bp.project_root, '') AS root_project_id,
    created_by              AS user_id,
    product_name,
    any(user_name)          AS user_name,
    any(name_of_user)       AS name_of_user,
    toInt64(sum(quantity))  AS administered,
    toUInt64(count())       AS task_rows
FROM unifyhack_workspace.rpt_src_task AS t
LEFT JOIN (SELECT project_id AS bp_project, project_root FROM build_projects) AS bp ON bp.bp_project = t.project_id
LEFT JOIN roots AS r ON r.root_id = bp.project_root
WHERE t.tenant_id = {tenant:String}
  AND ({campaign:String} = '' OR t.campaign_number = {campaign:String})
  AND ({root:String} = '' OR t.project_id IN (SELECT project_id FROM build_projects))
  AND administration_status = 'ADMINISTRATION_SUCCESS'
  AND product_name != ''
GROUP BY tenant_id, root_project_id, user_id, product_name;


-- --------------------------------------------------------------------------
-- REPORT QUERIES (examples for the backend)
-- --------------------------------------------------------------------------

-- Stock flow: one row per record, newest first.
-- SELECT record_date, created_at, event_type, entry_type, status, product_name, quantity,
--        sender_type, sender_name, receiver_type, receiver_name, waybill_number, user_name
-- FROM unifyhack_workspace.rpt_stock_movements
-- WHERE tenant_id = {tenant:String} AND campaign_number = {campaign:String}
--   AND record_date BETWEEN {from:Date32} AND {to:Date32}
-- ORDER BY created_at DESC;

-- SPAQ stock in hand by user (formula from stock.py; confirm before relying on it).
-- SELECT t.holder_id, t.holder_name, t.supplier_name, t.level_three_code, t.level_four_code, t.product_name,
--        t.received, t.issued, a.administered, t.returned_out - t.returned_in AS returned, t.lost, t.in_transit,
--        t.received - (t.returned_out - t.returned_in) - t.issued - a.administered - t.lost AS in_hand
-- FROM unifyhack_workspace.rpt_stock_holder_totals AS t
-- LEFT JOIN unifyhack_workspace.rpt_user_administered AS a
--     ON a.tenant_id = t.tenant_id AND a.campaign_number = t.campaign_number
--    AND a.user_id = t.holder_id AND a.product_name = t.product_name
-- WHERE t.tenant_id = {tenant:String} AND t.campaign_number = {campaign:String}
--   AND t.holder_type = 'STAFF' AND t.product_name IN ('SPAQ 1', 'SPAQ 2');
