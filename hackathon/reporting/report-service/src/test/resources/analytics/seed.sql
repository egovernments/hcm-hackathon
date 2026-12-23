CREATE TABLE dm_campaign_hierarchy (
    tenant_id LowCardinality(String),
    campaign_number LowCardinality(String),
    hierarchy_type LowCardinality(String),
    level_one_code LowCardinality(String),
    level_two_code LowCardinality(String),
    level_three_code LowCardinality(String),
    level_four_code LowCardinality(String),
    level_five_code LowCardinality(String),
    level_six_code LowCardinality(String),
    level_seven_code LowCardinality(String),
    level_eight_code LowCardinality(String),
    level_nine_code LowCardinality(String),
    node_level UInt8
) ENGINE = MergeTree ORDER BY (tenant_id, campaign_number, node_level);

INSERT INTO dm_campaign_hierarchy VALUES
    ('tenant.a', 'CTX-A', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_1', '', '', '', '', '', 4),
    ('tenant.a', 'CTX-A', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_2', '', '', '', '', '', 4),
    ('tenant.a', 'CTX-A', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A2', 'BND_POST_A2_1', '', '', '', '', '', 4),
    ('tenant.a', 'CTX-A', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A2', 'BND_DISTRICT_A3', '', '', '', '', '', '', 3),
    ('tenant.a', 'CTX-B', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_B1', 'BND_DISTRICT_B1', 'BND_POST_B1_1', '', '', '', '', '', 4),
    ('tenant.b', 'CTX-A', 'ADMIN', 'BND_COUNTRY_B', 'BND_PROVINCE_X1', 'BND_DISTRICT_X1', '', '', '', '', '', '', 3);

INSERT INTO dm_campaign_hierarchy VALUES
    ('tenant.a', 'CTX-A', 'HEALTH', 'BND_COUNTRY_A', 'BND_PROVINCE_A0', 'BND_DISTRICT_A1', 'BND_POST_A1_1', '', '', '', '', '', 4),
    ('tenant.a', 'CTX-A', 'HEALTH', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_HEALTH_ZONE_1', '', '', '', '', '', 4);

CREATE TABLE project_staff_entity (
    id String,
    tenant_id LowCardinality(String),
    user_id LowCardinality(String),
    role LowCardinality(String),
    boundary_code LowCardinality(String),
    is_deleted Bool,
    project_id String,
    project_type LowCardinality(String),
    campaign_number LowCardinality(String)
) ENGINE = ReplacingMergeTree ORDER BY (tenant_id, id);

INSERT INTO project_staff_entity VALUES
    ('PS-01', 'tenant.a', '00000000-0000-4000-8000-000000000001', 'NATIONAL_SUPERVISOR', 'BND_COUNTRY_A', false, 'PRJ-A-1', 'SMC', 'CTX-A'),
    ('PS-02', 'tenant.a', '00000000-0000-4000-8000-000000000001', 'NATIONAL_SUPERVISOR', 'BND_COUNTRY_A', false, 'PRJ-B-1', 'ITN', 'CTX-B'),
    ('PS-03', 'tenant.a', '00000000-0000-4000-8000-000000000002', 'DISTRICT_SUPERVISOR', '', false, 'PRJ-A-2', 'SMC', 'CTX-A'),
    ('PS-04', 'tenant.a', '00000000-0000-4000-8000-000000000003', 'DISTRICT_SUPERVISOR', 'BND_POST_A2_1', false, 'PRJ-A-3', 'SMC', 'CTX-A'),
    ('PS-05', 'tenant.a', '00000000-0000-4000-8000-000000000005', 'DISTRICT_SUPERVISOR', 'BND_DISTRICT_A1', false, 'PRJ-A-2', 'SMC', 'CTX-A'),
    ('PS-06', 'tenant.a', '00000000-0000-4000-8000-000000000006', 'DISTRICT_SUPERVISOR', 'BND_DISTRICT_B1', false, 'PRJ-B-2', 'ITN', 'CTX-B'),
    ('PS-07', 'tenant.b', '00000000-0000-4000-8000-000000000007', 'DISTRICT_SUPERVISOR', 'BND_DISTRICT_X1', false, 'PRJ-X-1', 'SMC', 'CTX-A'),
    ('PS-08', 'tenant.a', '00000000-0000-4000-8000-000000000008', 'DISTRICT_SUPERVISOR', '', false, 'PRJ-A-2', 'SMC', 'CTX-A'),
    ('PS-09', 'tenant.a', '00000000-0000-4000-8000-000000000009', 'DISTRIBUTOR', 'BND_DISTRICT_A1', false, 'PRJ-A-2', 'SMC', 'CTX-A'),
    ('PS-10', 'tenant.a', '00000000-0000-4000-8000-000000000010', 'DISTRICT_SUPERVISOR', 'BND_DISTRICT_A1', false, 'PRJ-A-2', 'SMC', 'CTX-A'),
    ('PS-11', 'tenant.a', '00000000-0000-4000-8000-000000000010', 'DISTRICT_SUPERVISOR', 'BND_DISTRICT_A2', false, 'PRJ-A-3', 'SMC', 'CTX-A'),
    ('PS-12', 'tenant.a', '00000000-0000-4000-8000-000000000011', 'DISTRICT_SUPERVISOR', 'BND_PROVINCE_A1', false, 'PRJ-A-4', 'SMC', 'CTX-A'),
    ('PS-13', 'tenant.a', '00000000-0000-4000-8000-000000000012', '', 'BND_DISTRICT_A2', false, 'PRJ-A-3', 'SMC', 'CTX-A'),
    ('PS-14', 'tenant.a', '00000000-0000-4000-8000-000000000013', '', '', false, 'PRJ-A-1', 'SMC', 'CTX-A'),
    ('PS-15', 'tenant.a', '00000000-0000-4000-8000-000000000014', 'DISTRICT_SUPERVISOR', 'BND_DISTRICT_A1', false, 'PRJ-A-2', 'SMC', 'CTX-A'),
    ('PS-16', 'tenant.a', '00000000-0000-4000-8000-000000000014', 'WAREHOUSE_MANAGER', 'BND_POST_A2_1', false, 'PRJ-A-3', 'SMC', 'CTX-A');

INSERT INTO project_staff_entity VALUES
    ('PS-05', 'tenant.a', '00000000-0000-4000-8000-000000000005', 'DISTRICT_SUPERVISOR', 'BND_DISTRICT_A1', true, 'PRJ-A-2', 'SMC', 'CTX-A');

CREATE TABLE project_entity (
    id String,
    tenant_id LowCardinality(String),
    project_id String,
    project_type LowCardinality(String),
    campaign_number LowCardinality(String),
    start_date Int64,
    end_date Int64
) ENGINE = ReplacingMergeTree ORDER BY (tenant_id, id);

INSERT INTO project_entity VALUES
    ('PRJ-A-1-HH', 'tenant.a', 'PRJ-A-1', 'SMC', 'CTX-A', 1793491200000, 1801353600000),
    ('PRJ-A-2-HH', 'tenant.a', 'PRJ-A-2', 'SMC', 'CTX-A', 1793577600000, 1800000000000),
    ('PRJ-A-3-NO_TARGET', 'tenant.a', 'PRJ-A-3', 'SMC', 'CTX-A', 0, 0),
    ('PRJ-B-1-HH', 'tenant.a', 'PRJ-B-1', 'ITN', 'CTX-B', 1798761600000, 1801353600000);

CREATE USER reader IDENTIFIED WITH plaintext_password BY 'reader' SETTINGS readonly = 2;
GRANT SELECT ON default.* TO reader;
GRANT CREATE TEMPORARY TABLE ON *.* TO reader;
