-- Local time as HH:MM, so it compares correctly with a threshold like 09:00.
-- A record made on an earlier day and edited today is not a vaccination of today.
SELECT
  user_name AS team_login,
  {assignments:Map(String, String)}[user_name] AS boundary_code,
  formatDateTime(min(recorded_at), '%H:%i', {timeZone:String}) AS value
FROM task_records
WHERE vaccinated AND toDate(recorded_at, {timeZone:String}) = {day:Date}
GROUP BY user_name
