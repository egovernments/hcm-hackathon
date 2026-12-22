-- Default clash rules. Sample values for the hackathon: the country administrator must confirm
-- the check level and the combinable pairs before real use.

INSERT INTO calendar_clash_setting (tenant_id, check_boundary_type, window_days)
VALUES ('default', 'District', 14)
ON CONFLICT (tenant_id) DO NOTHING;

INSERT INTO calendar_combinable_pair (tenant_id, type_a, type_b) VALUES
    ('default', 'MEASLES_RUBELLA', 'VITAMIN_A'),
    ('default', 'POLIO', 'VITAMIN_A'),
    ('default', 'SMC', 'VITAMIN_A'),
    ('default', 'MEASLES_RUBELLA', 'DEWORMING')
ON CONFLICT DO NOTHING;
