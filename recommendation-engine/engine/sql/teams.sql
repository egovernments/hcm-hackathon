-- The login name of each team, so that the supervisor reads it instead of an id. A login that the source keeps encrypted ("key number|text") is left out.
SELECT created_by AS worker, any(toString(user_name)) AS login FROM project_task_entity
WHERE tenant_id = {{tenant}} {{campaign}} AND toDate(task_dates) BETWEEN toDate({{start}}) - 1 AND toDate({{day}}) + 1
  AND user_name != '' AND NOT match(toString(user_name), '^[0-9]+[|]')
GROUP BY worker
