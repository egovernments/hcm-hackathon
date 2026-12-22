-- Names for the boundary codes above level 5 (levels 1-4), for the roll-up rows.
-- Parameters: {codes:Array(String)}
SELECT code, argMax(value, last_modified_date) AS name
FROM analytics.boundary_hierarchy_localization_dim
WHERE locale = 'en_IN' AND code IN {codes:Array(String)}
GROUP BY code
