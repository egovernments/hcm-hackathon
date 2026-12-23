-- Children vaccinated today. Starts from the target list, plus every carré that
-- has had a record, so that carrés with no records today still return a row with 0.
SELECT t.code AS boundary_code, v.children AS value
FROM (
  SELECT [level_one_code, level_two_code, level_three_code, level_four_code, level_five_code,
          level_six_code, level_seven_code, level_eight_code, level_nine_code][{carreLevel:UInt8}] AS code
  FROM dm_targets_base
  WHERE tenant_id = {tenant:String}
    AND campaign_number = {campaign:String}
    AND node_level = {carreLevel:UInt8}
  UNION DISTINCT
  SELECT boundary_code AS code FROM placed_records WHERE boundary_code != ''
) AS t
LEFT JOIN (
  SELECT boundary_code, uniqExact(child) AS children
  FROM placed_records
  WHERE vaccinated AND task_dates = {day:Date}
  GROUP BY boundary_code
) AS v ON v.boundary_code = t.code
