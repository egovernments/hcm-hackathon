-- AZT supervisor dashboard: boundary code -> name (localization messages of the kb boundaries) and the
-- boundary's path (state, LGA, ward, health facility codes) from lkp_boundary_levels.
SELECT l.boundary_code AS code,
       ifNull(nullIf(n.name, ''), l.boundary_code) AS name,
       l.level_two_code AS state_code,
       l.level_three_code AS lga_code,
       l.level_four_code AS ward_code,
       l.level_five_code AS hf_code
FROM analytics.lkp_boundary_levels AS l
LEFT JOIN (
    SELECT code, any(value) AS name
    FROM analytics.boundary_hierarchy_localization_dim
    WHERE value != ''
    GROUP BY code
) AS n ON n.code = l.boundary_code
WHERE l.tenant_id = 'kb'
