-- Counted from the records, not dm_suspected_fraud, so that the rule's
-- entriesPerMinute setting really changes the result.
SELECT
  user_name AS team_login,
  {assignments:Map(String, String)}[user_name] AS boundary_code,
  countIf(entries >= {entriesPerMinute:UInt32}) AS value
FROM (
  SELECT user_name, toStartOfMinute(created_time) AS minute, count() AS entries
  FROM project_task_entity
  WHERE tenant_id = {tenant:String}
    AND campaign_number = {campaign:String}
    AND administration_status IN ('ADMINISTRATION_SUCCESS', 'VISITED')
    AND delivered_to = 'INDIVIDUAL'
    AND task_dates = {day:Date}
  GROUP BY user_name, minute
)
GROUP BY user_name
