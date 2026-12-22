-- Each child counts once, on the day of its first dose. repeats = children given today who already had a dose record in this round
-- (this campaign gives one dose per child).
WITH t AS ({{tasks}}),
c AS (SELECT project_id, child, min(d) AS first_day, countIf(d = {{day}}) AS today, count() AS n
      FROM t WHERE st IN {{given}} AND child != '' GROUP BY project_id, child)
SELECT project_id, toString(first_day) AS day, count() AS given, countIf(today > 0) AS children_today, countIf(today > 0 AND n > 1) AS repeats
FROM c GROUP BY project_id, first_day
