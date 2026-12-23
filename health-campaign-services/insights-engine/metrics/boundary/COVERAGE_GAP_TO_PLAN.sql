-- Points behind plan. Plan is a straight line: campaign day / total days.
-- node_level: the table repeats each target at every level above it, so read only
-- the carré's own level.
SELECT
  t.code AS boundary_code,
  100 * v.children / t.target AS coverage,
  100 * {campaignDay:UInt32} / {totalDays:UInt32} AS plannedCoverage,
  plannedCoverage - coverage AS value
FROM (
  SELECT [level_one_code, level_two_code, level_three_code, level_four_code, level_five_code,
          level_six_code, level_seven_code, level_eight_code, level_nine_code][{carreLevel:UInt8}] AS code,
         max(target_population) AS target
  FROM dm_targets_base
  WHERE tenant_id = {tenant:String}
    AND campaign_number = {campaign:String}
    AND node_level = {carreLevel:UInt8}
    AND target_type = 'INDIVIDUAL'
  GROUP BY code
  HAVING target > 0
) AS t
LEFT JOIN (
  SELECT boundary_code, uniqExact(child) AS children
  FROM placed_records
  WHERE vaccinated
  GROUP BY boundary_code
) AS v ON v.boundary_code = t.code
