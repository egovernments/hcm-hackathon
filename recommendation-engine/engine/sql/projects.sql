SELECT project_id, any(boundary_code) AS facility FROM project_entity
WHERE tenant_id = {{tenant}} AND boundary_code != '' {{campaign}} GROUP BY project_id
