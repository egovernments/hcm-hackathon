-- One row per boundary and day in this table. code is the boundary's own code.
SELECT code AS boundary_code, sum(children_outstanding) AS value
FROM dm_missed_children_daily_by_node
WHERE tenant_id = {tenant:String}
  AND campaign_number = {campaign:String}
  AND node_level = {carreLevel:UInt8}
  AND event_date = {day:Date}
GROUP BY boundary_code
