-- The second half adds every assigned team with 0, so that a team with no
-- records still returns a row.
SELECT
  user_name AS team_login,
  {assignments:Map(String, String)}[user_name] AS boundary_code,
  sum(children) AS value
FROM (
  SELECT user_name, uniqExact(individual_id) AS children
  FROM project_task_entity
  WHERE tenant_id = {tenant:String}
    AND campaign_number = {campaign:String}
    AND administration_status IN ('ADMINISTRATION_SUCCESS', 'VISITED')
    AND delivered_to = 'INDIVIDUAL'
    AND task_dates = {day:Date}
  GROUP BY user_name
  UNION ALL
  SELECT arrayJoin(mapKeys({assignments:Map(String, String)})) AS user_name, 0 AS children
)
GROUP BY user_name
