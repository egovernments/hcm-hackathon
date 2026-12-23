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
    ('tenant.a', 'REF-CTX-A', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_1', '', '', '', '', '', 4),
    ('tenant.a', 'REF-CTX-A', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_2', '', '', '', '', '', 4),
    ('tenant.a', 'REF-CTX-A', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A2', 'BND_POST_A2_1', '', '', '', '', '', 4),
    ('tenant.a', 'REF-CTX-A', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A2', 'BND_DISTRICT_A3', '', '', '', '', '', '', 3),
    ('tenant.a', 'REF-CTX-B', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_B1', 'BND_DISTRICT_B1', 'BND_POST_B1_1', '', '', '', '', '', 4),
    ('tenant.b', 'REF-CTX-A', 'ADMIN', 'BND_COUNTRY_B', 'BND_PROVINCE_X1', 'BND_DISTRICT_X1', '', '', '', '', '', '', 3);

INSERT INTO dm_campaign_hierarchy VALUES
    ('tenant.a', 'REF-CTX-A', 'HEALTH', 'BND_COUNTRY_A', 'BND_PROVINCE_A0', 'BND_DISTRICT_A1', 'BND_POST_A1_1', '', '', '', '', '', 4),
    ('tenant.a', 'REF-CTX-A', 'HEALTH', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_HEALTH_ZONE_1', '', '', '', '', '', 4);

CREATE USER reader IDENTIFIED WITH plaintext_password BY 'reader' SETTINGS readonly = 2;
GRANT SELECT ON default.* TO reader;
GRANT CREATE TEMPORARY TABLE ON *.* TO reader;
