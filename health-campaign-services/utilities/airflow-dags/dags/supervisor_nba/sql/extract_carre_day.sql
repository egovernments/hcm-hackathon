-- One row per base-level boundary for one campaign day: every number the rules need,
-- plus the codes of every level above it, so the engine can roll up to any level.
-- The engine fills three placeholders from ClickHouse's own column list (never from
-- user input): base_col = the base level's column, base_level = its number,
-- ancestor_cols = one any(level_<n>_code) AS l<n>_code per level above it.
-- The base level = the lowest level any MDMS rule uses.
-- Children are counted with ADMINISTRATION_SUCCESS + INDIVIDUAL (data guide:
-- DELIVERED rows are take-home doses and would double count).
-- Parameters: {tenant:String} {campaign:String} {day:Date32} {cycle:Int32}
WITH
carres AS (
    SELECT {base_col} AS carre_code, sum(target_population) AS target,
           {ancestor_cols}
    FROM analytics.dm_targets_base
    WHERE tenant_id = {tenant:String} AND campaign_number = {campaign:String}
      AND node_level = {base_level} AND target_type IN ('3-11MONTH', '12-59MONTH')
      AND {base_col} != ''
    GROUP BY carre_code
),
activity AS (
    SELECT
        {base_col} AS carre_code,
        sumIf(task_rows, event_date = {day:Date32})                                            AS visits_today,
        sumIf(administered_count, event_date = {day:Date32}
              AND administration_status = 'ADMINISTRATION_SUCCESS')                            AS kids_today,
        sumIf(administered_count, administration_status = 'ADMINISTRATION_SUCCESS')            AS kids_to_date,
        sumIf(task_rows, event_date = {day:Date32}
              AND administration_status = 'BENEFICIARY_REFUSED')                               AS refused_today,
        sumIf(task_rows, administration_status = 'BENEFICIARY_REFUSED')                        AS refused_to_date
    FROM analytics.dm_smc_administered_by_beneficiary
    WHERE tenant_id = {tenant:String} AND campaign_number = {campaign:String}
      AND delivered_to = 'INDIVIDUAL'
      AND cycle_index = {cycle:Int32}
      AND event_date <= {day:Date32}
    GROUP BY carre_code
),
names AS (
    SELECT code, argMax(value, last_modified_date) AS name
    FROM analytics.boundary_hierarchy_localization_dim
    WHERE locale = 'en_IN'
    GROUP BY code
)
SELECT
    c.* EXCEPT (carre_code),
    c.carre_code                          AS carre_code,
    ifNull(n.name, c.carre_code)          AS carre_name,
    toInt64(ifNull(a.visits_today, 0))    AS visits_today,
    toInt64(ifNull(a.kids_today, 0))      AS kids_today,
    toInt64(ifNull(a.kids_to_date, 0))    AS kids_to_date,
    toInt64(ifNull(a.refused_today, 0))   AS refused_today,
    toInt64(ifNull(a.refused_to_date, 0)) AS refused_to_date
FROM carres AS c
LEFT JOIN activity AS a ON a.carre_code = c.carre_code
LEFT JOIN names    AS n ON n.code = c.carre_code
ORDER BY c.carre_code
