-- 1 - children vaccinated / doses used, campaign to date.
-- ASSUMED: the event_type and reason values, and transaction_date.
SELECT
  s.user_name AS team_login,
  {assignments:Map(String, String)}[user_name] AS boundary_code,
  s.vials AS vialsUsed,
  v.children AS childrenVaccinated,
  100 * (1 - v.children / (s.vials * {dosesPerVial:Float64})) AS value
FROM (
  SELECT
    facility_name AS user_name,
    sumIf(quantity_sum, event_type = 'ISSUED')
      - sumIf(quantity_sum, event_type = 'RETURNED')
      - sumIf(quantity_sum, reason IN ('DAMAGED', 'LOST')) AS vials
  FROM dm_stock_transactions
  WHERE tenant_id = {tenant:String}
    AND campaign_number = {campaign:String}
    AND facility_type = 'STAFF'
    AND transaction_date <= {day:Date}
  GROUP BY facility_name
  HAVING vials > 0
) AS s
LEFT JOIN (
  SELECT user_name, uniqExact(individual_id) AS children
  FROM project_task_entity
  WHERE tenant_id = {tenant:String}
    AND campaign_number = {campaign:String}
    AND administration_status IN ('ADMINISTRATION_SUCCESS', 'VISITED')
    AND delivered_to = 'INDIVIDUAL'
    AND task_dates <= {day:Date}
  GROUP BY user_name
) AS v ON v.user_name = s.user_name
