-- Hour in which the first of today's records arrived (hourly table), local time.
-- task_dates is the day of the record: yesterday's records that arrive this
-- morning must not hide that all of today's came late.
SELECT
  user_name AS team_login,
  {assignments:Map(String, String)}[user_name] AS boundary_code,
  formatDateTime(min(synced_hour), '%H:%i', {timeZone:String}) AS value
FROM dm_cdd_sync_hourly
WHERE tenant_id = {tenant:String}
  AND campaign_number = {campaign:String}
  AND task_dates = {day:Date}
  AND toDate(synced_hour, {timeZone:String}) = {day:Date}
  AND records > 0
GROUP BY user_name
