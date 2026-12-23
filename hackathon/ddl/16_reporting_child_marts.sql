-- ==========================================================================
-- REPORTING MART: COMBINED CHILD REPORT
--
-- Prepared table for the agentic reporting layer (hackathon/reporting): the
-- combined child report (COMBINED_REPORT.xlsx, 24 columns). Replaces the
-- Jupyter / Elasticsearch run of hackathon/scripts/combined_report_v5.py.
--
--   unifyhack_workspace.rpt_combined_child_report
--       one row per child per campaign cycle: area, user, dates, quantities,
--       statuses and the child's household, as IDs and codes
--
-- WHY. Worked out from the tasks on every run, the report reads all of a
-- tenant's tasks, beneficiaries and households. This table holds the result
-- once, so a report reads only one campaign and cycle of it, in seconds.
--
-- RULES:
--   * Cycle, age, gender, individual, beneficiary ID and redose come from the
--     task's own additional_details JSON. project_task_campaign_field holds
--     the same fields but is sorted by (id, key), so any campaign read scans
--     all of it.
--   * The project beneficiary's individual is authoritative (the join the ES
--     pipeline used); the task's individualClientReferenceId fills the gaps.
--   * Silver tables keep old versions: every read uses FINAL, and each lookup
--     keeps the latest row per key.
--   * IDs and codes only: child, household head and area names are looked up
--     by the report query at the end of this file, never stored.
--
-- BUILD. The database is a static snapshot, so the table is built once per
-- campaign instead of refreshed. The block first deletes that campaign's rows,
-- so a re-run replaces them. Run it with the team write account. Every table
-- is named with its database: the mart in unifyhack_workspace (the only
-- database where the account can create tables), the sources in analytics.
--   clickhouse-client --multiquery \
--     --param_tenant=<tenant> --param_root=<root project id> --param_campaign='' \
--     < 16_reporting_child_marts.sql
-- FIRST run 15a_reporting_project_roots.sql for the tenant: the root of each
-- project comes from the table it fills.
-- A campaign is a root project and its tree,
-- the way the report service sees it. Its sub-projects carry their own
-- campaign numbers, and two root projects can share a reference_id, so the
-- report service filters on root_project_id. --param_root builds one tree;
-- --param_campaign='<number>' with --param_root='' builds one campaign number,
-- as before. Both empty build every campaign of the tenant in one pass: the
-- cheapest way to load a whole tenant. One campaign still
-- reads the whole tenant's beneficiaries and households. A large tenant can
-- pass the 300 s query limit: clickHouse/src/load_combined_child_report.py
-- runs this file's statements in parts (--parts N) and skips what is loaded.
--
-- CHECKED on the hackathon server (2026-12-23): one row per (campaign, cycle,
-- project beneficiary); task rows equal the source tasks; children with
-- ADMINISTRATION_SUCCESS and their quantity equal
-- dm_smc_administered_by_beneficiary in every campaign-cycle. The demo tenant
-- builds in about 190 s, one of its campaigns in about 110 s.
--
-- NOT HERE (no source in this data): Zero Dose Status and Selected Vaccines.
-- The report query writes them as blanks.
-- ==========================================================================


-- --------------------------------------------------------------------------
-- 1. unifyhack_workspace.rpt_combined_child_report
-- Grain: one child (project beneficiary) per campaign cycle.
--
-- tasks      every task of a project beneficiary, with its JSON fields
-- per_child  one row per child per cycle: latest values, first and last
--            dates, quantities by status, redoses, the set of statuses
-- lookups    one row per key, latest version, empty keys skipped (with
--            join_use_nulls = 0 a missed LEFT JOIN yields '', which would
--            otherwise match every row with an empty key)
-- The SETTINGS at the end let the joins and groupings spill to disk, to stay
-- inside the team account's memory limit.
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS unifyhack_workspace.rpt_combined_child_report
(
    tenant_id                                LowCardinality(String),
    campaign_number                          LowCardinality(String),
    root_project_id                          LowCardinality(String) COMMENT 'Root project of the campaign tree: the campaign the report service filters on (its context_id). Campaign numbers alone cannot tell two campaigns apart',
    project_id                               LowCardinality(String),
    project_name                             LowCardinality(String),
    hierarchy_type                           LowCardinality(String),
    level_one_code                           LowCardinality(String),
    level_two_code                           LowCardinality(String),
    level_three_code                         LowCardinality(String),
    level_four_code                          LowCardinality(String),
    level_five_code                          LowCardinality(String),
    level_six_code                           LowCardinality(String),
    level_seven_code                         LowCardinality(String),
    level_eight_code                         LowCardinality(String),
    level_nine_code                          LowCardinality(String),
    cycle_index                              UInt8,
    event_date                               Date32,   -- first task date of the child in this cycle
    last_task_date                           Date32,
    project_beneficiary_client_reference_id  String,
    individual_client_reference_id           String,
    unique_beneficiary_id                    String,
    household_client_reference_id            String,
    head_individual_client_reference_id      String,
    registration_date                        Date32,   -- 1970-01-01 = no household found
    registered_by_user_name                  LowCardinality(String),
    registered_by_name                       LowCardinality(String),
    user_name                                LowCardinality(String),
    name_of_user                             LowCardinality(String),
    age                                      UInt32,   -- months at delivery; 0 = not recorded
    gender                                   LowCardinality(String),
    product_name                             LowCardinality(String),
    last_dose_date                           Date32,   -- 1970-01-01 = no dose
    administered_quantity                    Int64,    -- ADMINISTRATION_SUCCESS
    delivered_quantity                       Int64,    -- DELIVERED
    re_administered_tasks                    UInt32,
    re_administered_quantity                 Int64,
    statuses                                 Array(LowCardinality(String)),
    is_ineligible                            UInt8,
    is_referred                              UInt8,
    is_refused                               UInt8,
    is_closed_household                      UInt8,
    task_rows                                UInt32
)
ENGINE = MergeTree
PARTITION BY tenant_id
ORDER BY (tenant_id, campaign_number, cycle_index, event_date, project_beneficiary_client_reference_id)
COMMENT 'Reporting: one row per child per campaign cycle. See hackathon/ddl/16_reporting_child_marts.sql';

-- Tables made before root_project_id existed get it here; their old rows are
-- blank until rebuilt.
ALTER TABLE unifyhack_workspace.rpt_combined_child_report
    ADD COLUMN IF NOT EXISTS root_project_id LowCardinality(String)
    COMMENT 'Root project of the campaign tree: the campaign the report service filters on (its context_id). Campaign numbers alone cannot tell two campaigns apart' AFTER campaign_number;

DELETE FROM unifyhack_workspace.rpt_combined_child_report
WHERE tenant_id = {tenant:String}
  AND ({campaign:String} = '' OR campaign_number = {campaign:String})
  AND ({root:String} = '' OR root_project_id = {root:String});

INSERT INTO unifyhack_workspace.rpt_combined_child_report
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
    SELECT
        tenant_id,
        campaign_number,
        ifNull(bp.project_root, '')                                AS root_project_id,
        project_id,
        project_name,
        project_beneficiary_client_reference_id                    AS pb_ref,
        last_modified_time,
        task_dates,
        administration_status,
        product_name,
        quantity,
        user_name,
        name_of_user,
        (hierarchy_type, level_one_code, level_two_code, level_three_code, level_four_code,
         level_five_code, level_six_code, level_seven_code, level_eight_code, level_nine_code) AS path,
        JSONExtractArrayRaw(additional_details, 'fields')          AS field_list,
        mapFromArrays(arrayMap(e -> JSONExtractString(e, 'key'),   field_list),
                      arrayMap(e -> JSONExtractString(e, 'value'), field_list)) AS fields,
        toUInt8(toFloat64OrZero(fields['cycleIndex']))             AS cycle_index,
        toUInt32(toFloat64OrZero(fields['age']))                   AS age,
        fields['gender']                                           AS gender,
        fields['individualClientReferenceId']                      AS task_individual_ref,
        fields['uniqueBeneficiaryId']                              AS unique_beneficiary_id,
        lower(fields['reAdministered']) = 'true'                   AS re_administered
    FROM unifyhack_workspace.rpt_src_task
    LEFT JOIN (SELECT project_id AS bp_project, project_root FROM build_projects) AS bp ON bp.bp_project = project_id
    WHERE tenant_id = {tenant:String}
      AND ({campaign:String} = '' OR campaign_number = {campaign:String})
      AND ({root:String} = '' OR project_id IN (SELECT project_id FROM build_projects))
      AND project_beneficiary_client_reference_id != ''
),
-- One row per child per cycle.
per_child AS (
    SELECT
        tenant_id,
        campaign_number,
        root_project_id,
        cycle_index,
        pb_ref,
        argMax(project_id, last_modified_time)                                           AS project_id,
        argMax(project_name, last_modified_time)                                         AS project_name,
        argMaxIf(path, last_modified_time, path.2 != '')                                 AS path,
        min(task_dates)                                                                  AS event_date,
        max(task_dates)                                                                  AS last_task_date,
        argMaxIf(task_individual_ref, last_modified_time, task_individual_ref != '')     AS task_individual_ref,
        argMaxIf(unique_beneficiary_id, last_modified_time, unique_beneficiary_id != '') AS unique_beneficiary_id,
        argMax(user_name, last_modified_time)                                            AS user_name,
        argMax(name_of_user, last_modified_time)                                         AS name_of_user,
        argMaxIf(age, last_modified_time, age > 0)                                       AS age,
        argMaxIf(gender, last_modified_time, gender != '')                               AS gender,
        argMaxIf(product_name, last_modified_time,
                 administration_status IN ('DELIVERED', 'ADMINISTRATION_SUCCESS'))       AS product_name,
        maxIf(task_dates, administration_status IN ('DELIVERED', 'ADMINISTRATION_SUCCESS')) AS last_dose_date,
        sumIf(quantity, administration_status = 'ADMINISTRATION_SUCCESS')                AS administered_quantity,
        sumIf(quantity, administration_status = 'DELIVERED')                             AS delivered_quantity,
        toUInt32(countIf(re_administered))                                               AS re_administered_tasks,
        sumIf(quantity, re_administered)                                                 AS re_administered_quantity,
        arraySort(groupUniqArray(administration_status))                                 AS statuses,  -- sorted: same order on every load
        toUInt32(count())                                                                AS task_rows
    FROM tasks
    GROUP BY tenant_id, campaign_number, root_project_id, cycle_index, pb_ref
),
beneficiaries AS (
    SELECT client_reference_id,
           argMax(beneficiary_client_reference_id, last_modified_time) AS beneficiary_client_reference_id
    FROM analytics.project_beneficiary_entity FINAL
    WHERE tenant_id = {tenant:String} AND NOT is_deleted AND client_reference_id != ''
    GROUP BY client_reference_id
),
-- The project beneficiary's individual is authoritative (the join the ES
-- pipeline used), and the task's own individualClientReferenceId fills the gaps.
per_child_individual AS (
    SELECT
        c.*,
        if(b.beneficiary_client_reference_id != '', b.beneficiary_client_reference_id, c.task_individual_ref) AS individual_client_reference_id
    FROM per_child AS c
    LEFT JOIN beneficiaries AS b ON b.client_reference_id = c.pb_ref
),
-- An individual's household (latest membership if there is more than one).
child_household AS (
    SELECT
        individual_client_reference_id,
        argMax(household_client_reference_id, last_modified_time) AS household_client_reference_id
    FROM (
        -- filtered in a subquery: in the outer WHERE the name would mean the argMax alias
        SELECT individual_client_reference_id, household_client_reference_id, last_modified_time
        FROM analytics.household_member_entity FINAL
        WHERE tenant_id = {tenant:String} AND NOT is_deleted
          AND individual_client_reference_id != '' AND household_client_reference_id != ''
    )
    GROUP BY individual_client_reference_id
),
household_head AS (
    SELECT
        household_client_reference_id,
        argMax(individual_client_reference_id, last_modified_time) AS head_individual_client_reference_id
    FROM analytics.household_member_entity FINAL
    WHERE tenant_id = {tenant:String} AND NOT is_deleted AND is_head_of_household
      AND household_client_reference_id != '' AND individual_client_reference_id != ''
    GROUP BY household_client_reference_id
),
-- FINAL deduplicates on the table key (tenant_id, id), not on
-- client_reference_id, and some households share one: keep the latest.
households AS (
    SELECT
        client_reference_id,
        argMax(task_dates, last_modified_time)   AS task_dates,
        argMax(user_name, last_modified_time)    AS user_name,
        argMax(name_of_user, last_modified_time) AS name_of_user
    FROM unifyhack_workspace.rpt_src_household
    WHERE tenant_id = {tenant:String} AND NOT is_deleted AND client_reference_id != ''
    GROUP BY client_reference_id
)
SELECT
    c.tenant_id                                 AS tenant_id,
    c.campaign_number                           AS campaign_number,
    c.root_project_id                           AS root_project_id,
    c.project_id                                AS project_id,
    c.project_name                              AS project_name,
    c.path.1                                    AS hierarchy_type,
    c.path.2                                    AS level_one_code,
    c.path.3                                    AS level_two_code,
    c.path.4                                    AS level_three_code,
    c.path.5                                    AS level_four_code,
    c.path.6                                    AS level_five_code,
    c.path.7                                    AS level_six_code,
    c.path.8                                    AS level_seven_code,
    c.path.9                                    AS level_eight_code,
    c.path.10                                   AS level_nine_code,
    c.cycle_index                               AS cycle_index,
    c.event_date                                AS event_date,
    c.last_task_date                            AS last_task_date,
    c.pb_ref                                    AS project_beneficiary_client_reference_id,
    c.individual_client_reference_id            AS individual_client_reference_id,
    c.unique_beneficiary_id                     AS unique_beneficiary_id,
    ch.household_client_reference_id            AS household_client_reference_id,
    hh_head.head_individual_client_reference_id AS head_individual_client_reference_id,
    h.task_dates                                AS registration_date,
    h.user_name                                 AS registered_by_user_name,
    h.name_of_user                              AS registered_by_name,
    c.user_name                                 AS user_name,
    c.name_of_user                              AS name_of_user,
    c.age                                       AS age,               -- months, at delivery
    c.gender                                    AS gender,
    c.product_name                              AS product_name,
    c.last_dose_date                            AS last_dose_date,
    c.administered_quantity                     AS administered_quantity,
    c.delivered_quantity                        AS delivered_quantity,
    c.re_administered_tasks                     AS re_administered_tasks,
    c.re_administered_quantity                  AS re_administered_quantity,
    c.statuses                                  AS statuses,
    hasAny(c.statuses, ['INELIGIBLE', 'BENEFICIARY_INELIGIBLE']) AS is_ineligible,
    has(c.statuses, 'BENEFICIARY_REFERRED')     AS is_referred,
    has(c.statuses, 'BENEFICIARY_REFUSED')      AS is_refused,
    has(c.statuses, 'CLOSED_HOUSEHOLD')         AS is_closed_household,
    c.task_rows                                 AS task_rows
FROM per_child_individual AS c
LEFT JOIN child_household AS ch      ON ch.individual_client_reference_id = c.individual_client_reference_id
LEFT JOIN household_head  AS hh_head ON hh_head.household_client_reference_id = ch.household_client_reference_id
LEFT JOIN households      AS h       ON h.client_reference_id = ch.household_client_reference_id
SETTINGS join_algorithm = 'grace_hash', grace_hash_join_initial_buckets = 16,
         max_bytes_before_external_group_by = 1500000000, max_bytes_before_external_sort = 1500000000;


-- --------------------------------------------------------------------------
-- REPORT QUERY (for the backend)
-- --------------------------------------------------------------------------

-- Combined child report: the 24 columns of COMBINED_REPORT.xlsx for one
-- campaign, cycle and date range. Read-only. Child, household head and area
-- names are looked up from analytics here.
--   {tenant:String}, {root:String}      whose report (root project id)
--   {cycle:UInt8}                       cycle, e.g. 1 (shown as '01')
--   {d_from:Date}, {d_to:Date}          range of the child's first task date in the cycle
--   {locale:String}                     language of the area names, e.g. en_IN
-- Age: months as recorded at delivery; if not recorded, full months from date
-- of birth to the dose date (or the last task date); blank if neither.
-- Quantity Administered: ADMINISTRATION_SUCCESS + DELIVERED (to be confirmed
-- with the SME). Blanks are '' so a CSV shows an empty cell, not \N.
-- The team account returns at most 5M rows per query.
-- WITH r AS (
--     SELECT * FROM unifyhack_workspace.rpt_combined_child_report
--     WHERE tenant_id = {tenant:String} AND root_project_id = {root:String}
--       AND cycle_index = {cycle:UInt8}
--       AND event_date BETWEEN {d_from:Date} AND {d_to:Date}
-- ),
-- boundary_names AS (
--     SELECT code, any(value) AS value FROM analytics.boundary_hierarchy_localization_dim
--     WHERE tenant_id = {tenant:String}
--       AND hierarchy_type IN (SELECT DISTINCT hierarchy_type FROM r)
--       AND module = concat('hcm-boundary-', lower(hierarchy_type)) AND locale = {locale:String}
--       AND code IN (SELECT arrayJoin([level_two_code, level_three_code, level_four_code, level_five_code]) FROM r)
--     GROUP BY code
-- ),
-- person_names AS (
--     SELECT client_reference_id,
--            argMax(given_name, row_version)    AS given_name,
--            argMax(date_of_birth, row_version) AS date_of_birth
--     FROM analytics.stg_individual
--     WHERE tenant_id = {tenant:String}
--       AND client_reference_id IN (SELECT arrayJoin([individual_client_reference_id, head_individual_client_reference_id]) FROM r)
--     GROUP BY client_reference_id
-- )
-- SELECT
--     if(b2.value != '', b2.value, r.level_two_code)      AS `REGION`,
--     if(b3.value != '', b3.value, r.level_three_code)    AS `DISTRICT`,
--     if(b4.value != '', b4.value, r.level_four_code)     AS `Health Facility`,
--     if(b5.value != '', b5.value, r.level_five_code)     AS `Locality`,
--     r.user_name                                         AS `Username`,
--     r.name_of_user                                      AS `Name of User`,
--     r.product_name                                      AS `Product Name`,
--     if(r.registration_date = '1970-01-01', '', toString(r.registration_date)) AS `Date of Registration`,
--     if(r.last_dose_date = '1970-01-01', '', toString(r.last_dose_date))       AS `Date of Administration`,
--     child.given_name                                    AS `Child Name`,
--     multiIf(r.age > 0, toString(r.age),
--             child.date_of_birth != '1970-01-01'
--                 AND child.date_of_birth <= if(r.last_dose_date != '1970-01-01', r.last_dose_date, r.last_task_date),
--             toString(age('month', child.date_of_birth,
--                          if(r.last_dose_date != '1970-01-01', r.last_dose_date, r.last_task_date))),
--             '')                                 AS `Age`,
--     r.gender                                            AS `Gender`,
--     leftPad(toString(r.cycle_index), 2, '0')            AS `Cycle`,              -- '02', as in the Excel
--     ''                                                  AS `Zero Dose Status`,   -- not in this data
--     ''                                                  AS `Selected Vaccines`,  -- not in this data
--     r.unique_beneficiary_id                             AS `Beneficiary ID (Child)`,
--     r.household_client_reference_id                     AS `Household Client Reference ID`,
--     head.given_name                                     AS `Household Head Name`,
--     r.administered_quantity + r.delivered_quantity      AS `Quantity Administered`,  -- or one of the two; decide
--     r.re_administered_quantity                          AS `Redose Quantity Administered`,
--     if(r.is_ineligible, 'yes', 'no')                    AS `BENEFICIARY_INELIGIBLE`,
--     if(r.is_referred, 'yes', 'no')                      AS `BENEFICIARY_REFERRED`,
--     if(r.is_refused, 'yes', 'no')                       AS `BENEFICIARY_REFUSED`,
--     if(r.is_closed_household, 'yes', 'no')              AS `CLOSED_HOUSEHOLD`
-- FROM r
-- LEFT JOIN boundary_names AS b2 ON b2.code = r.level_two_code
-- LEFT JOIN boundary_names AS b3 ON b3.code = r.level_three_code
-- LEFT JOIN boundary_names AS b4 ON b4.code = r.level_four_code
-- LEFT JOIN boundary_names AS b5 ON b5.code = r.level_five_code
-- LEFT JOIN person_names   AS child ON child.client_reference_id = r.individual_client_reference_id
-- LEFT JOIN person_names   AS head  ON head.client_reference_id  = r.head_individual_client_reference_id;
