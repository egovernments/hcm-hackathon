-- The second half adds every assigned team with 0, so that a team with no
-- records still returns a row.
SELECT
  user_name AS team_login,
  {assignments:Map(String, String)}[user_name] AS boundary_code,
  sum(received) AS value
FROM (
  SELECT user_name, sum(records) AS received
  FROM dm_cdd_sync_hourly
  WHERE tenant_id = {tenant:String}
    AND campaign_number = {campaign:String}
    AND task_dates = {day:Date}
    AND toDate(synced_hour, {timeZone:String}) = {day:Date}
  GROUP BY user_name
  UNION ALL
  SELECT arrayJoin(mapKeys({assignments:Map(String, String)})) AS user_name, 0 AS received
)
GROUP BY user_name
