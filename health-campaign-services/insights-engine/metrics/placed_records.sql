-- Every task record with the carré it counts in. Any metric that reads FROM
-- placed_records gets this query in front of it.
--   boundary_code: the carré whose outline contains the record's GPS point.
--     Only if GPS can't tell (no point, or outside every outline) is it the
--     carré selected in the app. A point on a shared edge keeps the selected one.
--   placed_by: 'GPS' or 'SELECTED', so the fallback is never hidden.
-- outlines: a temporary table the engine sends with the query, one row per shape.
-- The grid of 0.01 degree cells (about 1 km) means each point is only compared
-- with the carrés near it.
-- ASSUMED: columns named latitude and longitude. 0,0 means no GPS.
SELECT
  r.individual_id AS individual_id, r.user_name AS user_name,
  r.administration_status AS administration_status, r.delivered_to AS delivered_to,
  r.task_dates AS task_dates, r.lon AS lon, r.lat AS lat,
  r.level_five_code AS selected_code,
  if(empty(g.inside), 'SELECTED', 'GPS') AS placed_by,
  if(empty(g.inside) OR has(g.inside, selected_code), selected_code, g.inside[1]) AS boundary_code
FROM (
  SELECT *, toFloat64(ifNull(longitude, 0)) AS lon, toFloat64(ifNull(latitude, 0)) AS lat
  FROM project_task_entity
  WHERE tenant_id = {tenant:String}
    AND campaign_number = {campaign:String}
    AND task_dates <= {day:Date}
) AS r
LEFT JOIN (
  SELECT p.lon AS lon, p.lat AS lat, arraySort(groupUniqArray(o.code)) AS inside
  FROM (
    SELECT DISTINCT
      toFloat64(ifNull(longitude, 0)) AS lon, toFloat64(ifNull(latitude, 0)) AS lat,
      toInt32(floor(lon * 100)) AS x, toInt32(floor(lat * 100)) AS y
    FROM project_task_entity
    WHERE tenant_id = {tenant:String}
      AND campaign_number = {campaign:String}
      AND task_dates <= {day:Date}
      AND NOT (lon = 0 AND lat = 0)
  ) AS p
  JOIN (
    SELECT
      code, ring,
      arrayJoin(range(toInt32(floor(arrayMin(c -> c.1, ring) * 100)), toInt32(floor(arrayMax(c -> c.1, ring) * 100)) + 1)) AS x,
      arrayJoin(range(toInt32(floor(arrayMin(c -> c.2, ring) * 100)), toInt32(floor(arrayMax(c -> c.2, ring) * 100)) + 1)) AS y
    FROM outlines
  ) AS o ON o.x = p.x AND o.y = p.y
  WHERE pointInPolygon((p.lon, p.lat), o.ring)
  GROUP BY lon, lat
) AS g ON g.lon = r.lon AND g.lat = r.lat
