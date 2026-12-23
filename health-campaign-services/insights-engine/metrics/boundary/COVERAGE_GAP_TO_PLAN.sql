-- Points behind plan. Plan is a straight line: campaign day / total days.
SELECT
  t.level_five_code AS boundary_code,
  100 * v.children / t.target AS coverage,
  100 * {campaignDay:UInt32} / {totalDays:UInt32} AS plannedCoverage,
  plannedCoverage - coverage AS value
FROM (
  SELECT level_five_code, max(target_population) AS target
  FROM dm_targets_base
  WHERE tenant_id = {tenant:String}
    AND campaign_number = {campaign:String}
    AND node_level = 5
    AND target_type = 'INDIVIDUAL'
  GROUP BY level_five_code
  HAVING target > 0
) AS t
LEFT JOIN (
  SELECT boundary_code, uniqExact(individual_id) AS children
  FROM placed_records
  WHERE administration_status IN ('ADMINISTRATION_SUCCESS', 'VISITED')
    AND delivered_to = 'INDIVIDUAL'
    AND task_dates <= {day:Date}
  GROUP BY boundary_code
) AS v ON v.boundary_code = t.level_five_code
