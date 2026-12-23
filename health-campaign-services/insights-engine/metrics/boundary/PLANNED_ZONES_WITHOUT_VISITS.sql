-- DRAFT, switched off in sqlgen.BLOCKED until we have the microplan data.
-- ASSUMED: the microplan_zones table and all its columns. A visit is any
-- task record up to today whose GPS point falls inside the outline.
SELECT
  boundary_code,
  countIf(visits = 0) AS value,
  arrayStringConcat(arraySort(groupArrayIf(zone_name, visits = 0)), ', ') AS zoneNames
FROM (
  SELECT
    a.level_five_code AS boundary_code,
    a.zone_name AS zone_name,
    countIf(pointInPolygon((v.lon, v.lat), a.outline)) AS visits
  FROM microplan_zones AS a
  LEFT JOIN (
    SELECT boundary_code AS visited_code, lon, lat
    FROM placed_records
    WHERE placed_by = 'GPS'
  ) AS v ON v.visited_code = a.level_five_code
  WHERE a.tenant_id = {tenant:String}
    AND a.campaign_number = {campaign:String}
    AND a.planned_day <= {campaignDay:UInt32}
  GROUP BY boundary_code, zone_name
)
GROUP BY boundary_code
