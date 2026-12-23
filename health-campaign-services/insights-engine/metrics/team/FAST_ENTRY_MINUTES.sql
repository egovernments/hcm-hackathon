-- Counted from the records, not dm_suspected_fraud, so that the rule's
-- entriesPerMinute setting really changes the result.
-- A record made on an earlier day and edited today is not an entry of today.
SELECT
  user_name AS team_login,
  {assignments:Map(String, String)}[user_name] AS boundary_code,
  countIf(entries >= {entriesPerMinute:UInt32}) AS value
FROM (
  SELECT user_name, toStartOfMinute(recorded_at) AS minute, uniqExact(task_id) AS entries
  FROM task_records
  WHERE vaccinated AND toDate(recorded_at, {timeZone:String}) = {day:Date}
  GROUP BY user_name, minute
)
GROUP BY user_name
