-- Place names, so that the supervisor reads a name and not a code.
SELECT code, any(value) AS name FROM boundary_hierarchy_localization_dim
WHERE tenant_id = {{tenant}} AND module = 'hcm-boundary-admin' AND code IN (SELECT boundary_code FROM project_entity WHERE tenant_id = {{tenant}} {{campaign}})
GROUP BY code
