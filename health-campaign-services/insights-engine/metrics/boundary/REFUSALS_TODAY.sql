SELECT
  boundary_code,
  uniqExactIf(individual_id, task_dates = {day:Date}) AS value,
  uniqExact(individual_id) AS valueToDate
FROM placed_records
WHERE administration_status = 'BENEFICIARY_REFUSED'
    AND task_dates <= {day:Date}
GROUP BY boundary_code
