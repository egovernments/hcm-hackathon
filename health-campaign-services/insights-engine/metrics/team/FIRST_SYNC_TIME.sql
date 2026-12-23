-- Hour in which the first record of the day arrived (hourly table), local time.
SELECT
  user_name AS team_login,
  {assignments:Map(String, String)}[user_name] AS boundary_code,
  formatDateTime(min(synced_hour), '%H:%i', {timeZone:String}) AS value
FROM dm_cdd_sync_hourly
WHERE tenant_id = {tenant:String}
    AND campaign_number = {campaign:String}
    AND toDate(synced_hour, {timeZone:String}) = {day:Date}
    AND records > 0
GROUP BY user_name
