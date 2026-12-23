-- The login name of each team, so that the supervisor reads it instead of an id. A login that the source keeps encrypted ("key number|text")
-- becomes the short code of the Superset dashboards (su_azt_task.sql), so that a team has one name everywhere.
SELECT created_by AS worker, any(if(match(toString(user_name), '^[0-9]+[|]'), concat('TM-', substring(hex(cityHash64(user_name)), 1, 8)), toString(user_name))) AS login
FROM project_task_entity
WHERE tenant_id = {{tenant}} {{campaign}} AND toDate(task_dates) BETWEEN toDate({{start}}) - 1 AND toDate({{day}}) + 1 AND user_name != ''
GROUP BY worker
