SELECT level_five_code AS boundary_code, sum(children_outstanding) AS value
FROM dm_missed_children_daily_by_node
WHERE tenant_id = {tenant:String}
    AND campaign_number = {campaign:String}
    AND node_level = 5
    AND task_dates = {day:Date}
GROUP BY level_five_code
