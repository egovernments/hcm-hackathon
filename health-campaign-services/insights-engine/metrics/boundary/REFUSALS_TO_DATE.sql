SELECT
  boundary_code,
  uniqExact(child) AS value
FROM placed_records
WHERE refused
GROUP BY boundary_code
