-- Projects that start after the replay day belong to a later campaign.
SELECT boundary_code AS code, max(overall_target) AS target FROM project_entity
WHERE tenant_id = {{tenant}} AND target_type = {{target_type}} AND boundary_code != '' {{campaign}}
  AND toDate(toDateTime(intDiv(start_date, 1000), {{tz}})) <= {{day}}
GROUP BY code
