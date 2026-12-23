SELECT
  boundary_code,
  uniqExactIf(child, task_dates = {day:Date}) AS value,
  uniqExact(child) AS valueToDate
FROM placed_records
WHERE refused
GROUP BY boundary_code
