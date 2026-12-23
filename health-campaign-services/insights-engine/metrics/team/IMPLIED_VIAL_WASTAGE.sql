-- 1 - children vaccinated / doses used, campaign to date.
-- facility_type STAFF: stock held by a team, and facility_name is its login.
-- RECEIVED came in to the team. DISPATCHED left it unused: returned, lost or damaged.
-- ASSUMED: one unit of stock is one vial. Set dosesPerVial to the doses in one unit.
SELECT
  s.user_name AS team_login,
  {assignments:Map(String, String)}[user_name] AS boundary_code,
  s.vials AS vialsUsed,
  v.children AS childrenVaccinated,
  100 * (1 - v.children / (s.vials * {dosesPerVial:Float64})) AS value
FROM (
  SELECT
    facility_name AS user_name,
    sumIf(quantity_sum, upper(event_type) = 'RECEIVED')
      - sumIf(quantity_sum, upper(event_type) = 'DISPATCHED') AS vials
  FROM dm_stock_transactions
  WHERE tenant_id = {tenant:String}
    AND campaign_number = {campaign:String}
    AND upper(facility_type) = 'STAFF'
    AND task_dates BETWEEN {startDate:Date} AND {day:Date}
  GROUP BY facility_name
  HAVING vials > 0
) AS s
LEFT JOIN (
  SELECT user_name, uniqExact(child) AS children
  FROM task_records
  WHERE vaccinated
  GROUP BY user_name
) AS v ON v.user_name = s.user_name
