SELECT
  boundary_code,
  uniqExact(individual_id) AS value
FROM placed_records
WHERE administration_status = 'BENEFICIARY_REFUSED'
    AND task_dates <= {day:Date}
GROUP BY boundary_code
