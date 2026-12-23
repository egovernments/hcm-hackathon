-- Local time as HH:MM, so it compares correctly with a threshold like 09:00.
SELECT
  user_name AS team_login,
  {assignments:Map(String, String)}[user_name] AS boundary_code,
  formatDateTime(min(created_time), '%H:%i', {timeZone:String}) AS value
FROM project_task_entity
WHERE tenant_id = {tenant:String}
    AND campaign_number = {campaign:String}
    AND administration_status IN ('ADMINISTRATION_SUCCESS', 'VISITED')
    AND delivered_to = 'INDIVIDUAL'
    AND task_dates = {day:Date}
GROUP BY user_name
