-- Records that fall in a carré, by teams assigned to a different one.
WITH
  {assignments:Map(String, String)}[user_name] AS assigned,
  assigned != '' AND assigned != boundary_code AS visiting
SELECT
  boundary_code,
  uniqExactIf(task_id, visiting) AS value,
  arrayStringConcat(arraySort(groupUniqArrayIf(user_name, visiting)), ', ') AS visitingTeam
FROM placed_records
WHERE task_dates = {day:Date}
GROUP BY boundary_code
