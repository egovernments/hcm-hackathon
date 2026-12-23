-- One row per task (the source holds each task twice). {{asof}} keeps only records that had reached the server. {{later_doses}} leaves out doses that the family gives later.
SELECT task_id,
       argMax(boundary_code, last_modified_time) AS area,
       any(created_by) AS worker,
       any(project_id) AS project_id,
       argMax(administration_status, last_modified_time) AS st,
       trim(argMax(delivery_comments, last_modified_time)) AS reason,
       any(project_beneficiary_client_reference_id) AS child,
       toDateTime(intDiv(min(created_time), 1000), {{tz}}) AS at,
       toDateTime(min(synced_time_stamp), {{tz}}) AS synced,
       toDate(at) AS d
FROM project_task_entity
WHERE tenant_id = {{tenant}} {{campaign}} AND toDate(task_dates) BETWEEN toDate({{start}}) - 1 AND toDate({{day}}) + 1 {{asof}}
GROUP BY task_id
HAVING d BETWEEN {{start}} AND {{day}} {{later_doses}}
