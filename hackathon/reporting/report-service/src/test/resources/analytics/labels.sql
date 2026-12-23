CREATE TABLE boundary_hierarchy_localization_dim (
    id String, tenant_id LowCardinality(String), module LowCardinality(String), code String, value String,
    locale LowCardinality(String), last_modified_date DateTime64(3, 'UTC')
) ENGINE = MergeTree ORDER BY (tenant_id, module, locale, code);

INSERT INTO boundary_hierarchy_localization_dim VALUES
    ('l1', 'north', 'module-a', 'N_P1', 'Old Province', 'en_IN', '2026-01-01 00:00:00'),
    ('l2', 'north', 'module-b', 'N_P1', 'First Province', 'en_IN', '2026-02-01 00:00:00'),
    ('l3', 'north', 'module-a', 'N_D1', 'River District', 'en_IN', '2026-01-01 00:00:00'),
    ('l4', 'north', 'module-b', 'N_D1', ' ', 'en_IN', '2026-02-01 00:00:00'),
    ('l5', 'north', 'module-a', 'N_D2', '', 'en_IN', '2026-01-01 00:00:00'),
    ('l6', 'north', 'module-a', 'N_P1', 'Première province', 'fr_IN', '2026-03-01 00:00:00'),
    ('l7', 'south', 'module-a', 'N_P1', 'Other tenant', 'en_IN', '2026-03-01 00:00:00'),
    ('l8', 'north', 'module-a', 'N_LAND', 'North Land', 'en_IN', '2026-01-01 00:00:00');
