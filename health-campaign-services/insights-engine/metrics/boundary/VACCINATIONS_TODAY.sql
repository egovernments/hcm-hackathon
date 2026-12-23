-- Children vaccinated today. Starts from the target list so that carrés with
-- no records still return a row with 0.
SELECT t.level_five_code AS boundary_code, v.children AS value
FROM (
  SELECT DISTINCT level_five_code FROM dm_targets_base
  WHERE tenant_id = {tenant:String}
    AND campaign_number = {campaign:String}
    AND node_level = 5
) AS t
LEFT JOIN (
  SELECT boundary_code, uniqExact(individual_id) AS children
  FROM placed_records
  WHERE administration_status IN ('ADMINISTRATION_SUCCESS', 'VISITED')
    AND delivered_to = 'INDIVIDUAL'
    AND task_dates = {day:Date}
  GROUP BY boundary_code
) AS v ON v.boundary_code = t.level_five_code
