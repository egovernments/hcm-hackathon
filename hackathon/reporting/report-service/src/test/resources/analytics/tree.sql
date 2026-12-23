CREATE TABLE stg_project (
    _ingested_at DateTime64(3) DEFAULT now64(3), id String, tenant_id LowCardinality(String), name String,
    project_type LowCardinality(String), start_date Int64, end_date Int64, project_hierarchy String,
    last_modified_time Int64, is_deleted Bool
) ENGINE = ReplacingMergeTree(last_modified_time) ORDER BY id;

CREATE TABLE stg_project_address (
    _ingested_at DateTime64(3) DEFAULT now64(3), id String, tenant_id LowCardinality(String), project_id String,
    boundary LowCardinality(String), boundary_type LowCardinality(String)
) ENGINE = ReplacingMergeTree(_ingested_at) ORDER BY id;

CREATE TABLE stg_project_target (
    _ingested_at DateTime64(3) DEFAULT now64(3), id String, project_id String, beneficiary_type LowCardinality(String),
    total_no Int64, target_no Int64, is_deleted Bool, last_modified_time Int64
) ENGINE = ReplacingMergeTree(last_modified_time) ORDER BY id;

CREATE TABLE stg_project_task (
    _ingested_at DateTime64(3) DEFAULT now64(3), id String, tenant_id LowCardinality(String), project_id String,
    project_beneficiary_client_reference_id String, additional_details String, client_created_time Int64,
    last_modified_time Int64, is_deleted Bool, status LowCardinality(String)
) ENGINE = ReplacingMergeTree(last_modified_time) ORDER BY id;

INSERT INTO stg_project (id, tenant_id, name, project_type, start_date, end_date, project_hierarchy, last_modified_time, is_deleted) VALUES
    ('n0', 'north', 'North round campaign', 'TYPE-A', 1767225600000, 1769817600000, '', 1, false),
    ('n1', 'north', 'North round campaign', 'TYPE-A', 1767225600000, 1769817600000, 'n0.n1', 1, false),
    ('nd1', 'north', 'North round campaign', 'TYPE-A', 1767225600000, 1769817600000, 'n0.n1.nd1', 1, false),
    ('nd2', 'north', 'North round campaign', 'TYPE-A', 1767225600000, 1769817600000, 'n0.n1.nd2', 1, false),
    ('na11', 'north', 'North round campaign', 'TYPE-A', 1767225600000, 1769817600000, 'n0.n1.nd1.na11', 1, false),
    ('na12', 'north', 'North round campaign', 'TYPE-A', 1767225600000, 1769817600000, 'n0.n1.nd1.na12', 1, false),
    ('na21', 'north', 'North round campaign', 'TYPE-A', 1767225600000, 1769817600000, 'n0.n1.nd2.na21', 1, false),
    ('nx', 'north', 'Deleted area', 'TYPE-A', 1767225600000, 1769817600000, 'n0.n1.nx', 1, true),
    ('ne0', 'north', 'Campaign without deliveries', 'TYPE-A', 1767225600000, 1769817600000, 'ne0', 1, false),
    ('s0', 'south', 'South campaign', 'TYPE-B', 1770000000000, 1772000000000, 's0', 1, false),
    ('s1', 'south', 'South campaign', 'TYPE-B', 1770000000000, 1772000000000, 's0.s1', 1, false),
    ('s2', 'south', 'South campaign', 'TYPE-B', 1770000000000, 1772000000000, 's0.s2', 1, false);

INSERT INTO stg_project_address (id, tenant_id, project_id, boundary, boundary_type) VALUES
    ('an0', 'north', 'n0', 'N_LAND', 'Country'), ('an1', 'north', 'n1', 'N_P1', 'State'),
    ('and1', 'north', 'nd1', 'N_D1', 'LGA'), ('and2', 'north', 'nd2', 'N_D2', 'LGA'),
    ('ana11', 'north', 'na11', 'N_A11', 'Ward'), ('ana12', 'north', 'na12', 'N_A12', 'Ward'),
    ('ana21', 'north', 'na21', 'N_A21', 'Ward'), ('anx', 'north', 'nx', 'N_DX', 'LGA'),
    ('ane0', 'north', 'ne0', 'N_LAND', 'Country'),
    ('as0', 'south', 's0', 'S_LAND', 'Country'), ('as1', 'south', 's1', 'S_P1', 'State'), ('as2', 'south', 's2', 'S_P2', 'State');

INSERT INTO stg_project_target (id, project_id, beneficiary_type, total_no, target_no, is_deleted, last_modified_time) VALUES
    ('t1', 'n1', 'INDIVIDUAL', 0, 30, false, 1), ('td1', 'nd1', 'INDIVIDUAL', 0, 20, false, 1), ('td2', 'nd2', 'INDIVIDUAL', 0, 10, false, 1),
    ('ta11', 'na11', 'INDIVIDUAL', 0, 12, false, 1), ('ta12', 'na12', 'INDIVIDUAL', 0, 8, false, 1), ('ta21', 'na21', 'INDIVIDUAL', 0, 10, false, 1),
    ('tp11', 'na11', 'PRODUCT', 0, 99, false, 1), ('tx11', 'na11', 'INDIVIDUAL', 0, 500, true, 1),
    ('ts1', 's1', 'INDIVIDUAL', 0, 5, false, 1), ('ts2', 's2', 'INDIVIDUAL', 0, 4, false, 1);

INSERT INTO stg_project_task (id, tenant_id, project_id, project_beneficiary_client_reference_id, additional_details, client_created_time, last_modified_time, is_deleted, status)
SELECT concat('n11-c1-', toString(number)), 'north', 'na11', concat('n11-', toString(number)),
       '{"schema":"Task","version":1,"fields":[{"key":"cycleIndex","value":"01"}]}', 1767312000000, 1, false, 'ADMINISTRATION_SUCCESS' FROM numbers(9)
UNION ALL SELECT concat('n11-c2-', toString(number)), 'north', 'na11', concat('n11-', toString(number)),
       '{"schema":"Task","version":1,"fields":[{"key":"cycleIndex","value":"02"}]}', 1769904000000, 1, false, 'ADMINISTRATION_SUCCESS' FROM numbers(6)
UNION ALL SELECT concat('n12-c1-', toString(number)), 'north', 'na12', concat('n12-', toString(number)),
       '{"schema":"Task","version":1,"fields":[{"key":"cycleIndex","value":"01"}]}', 1767312000000, 1, false, 'ADMINISTRATION_SUCCESS' FROM numbers(4)
UNION ALL SELECT concat('n21-c1-', toString(number)), 'north', 'na21', concat('n21-', toString(number)),
       '{"schema":"Task","version":1,"fields":[{"key":"cycleIndex","value":"01"}]}', 1767312000000, 1, false, 'ADMINISTRATION_SUCCESS' FROM numbers(10)
UNION ALL SELECT concat('n21-v-', toString(number)), 'north', 'na21', concat('n21-v', toString(number)),
       '{"schema":"Task","version":1,"fields":[{"key":"cycleIndex","value":"01"}]}', 1767312000000, 1, false, 'VISITED' FROM numbers(3)
UNION ALL SELECT concat('s1-', toString(number)), 'south', 's1', concat('s1-', toString(number)),
       '{"schema":"Task","version":1,"fields":[{"key":"cycleIndex","value":"01"}]}', 1770086400000, 1, false, 'ADMINISTRATION_SUCCESS' FROM numbers(2);
