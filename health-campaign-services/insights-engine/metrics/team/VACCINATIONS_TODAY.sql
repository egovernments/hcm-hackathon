-- The second half adds every assigned team with 0, so that a team with no
-- records still returns a row.
SELECT
  user_name AS team_login,
  {assignments:Map(String, String)}[user_name] AS boundary_code,
  sum(children) AS value
FROM (
  SELECT user_name, uniqExact(child) AS children
  FROM task_records
  WHERE vaccinated AND task_dates = {day:Date}
  GROUP BY user_name
  UNION ALL
  SELECT arrayJoin(mapKeys({assignments:Map(String, String)})) AS user_name, 0 AS children
)
GROUP BY user_name
