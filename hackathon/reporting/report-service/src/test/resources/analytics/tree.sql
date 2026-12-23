CREATE TABLE rpt_project (
    _ingested_at DateTime64(3) DEFAULT now64(3), id String, tenant_id LowCardinality(String), name String,
    project_type LowCardinality(String), start_date Int64, end_date Int64, project_hierarchy String,
    reference_id String DEFAULT concat('REF-', id),
    last_modified_time Int64, is_deleted Bool
) ENGINE = ReplacingMergeTree(last_modified_time) ORDER BY id;

CREATE TABLE rpt_project_address (
    _ingested_at DateTime64(3) DEFAULT now64(3), id String, tenant_id LowCardinality(String), project_id String,
    boundary LowCardinality(String), boundary_type LowCardinality(String)
) ENGINE = ReplacingMergeTree(_ingested_at) ORDER BY id;

CREATE TABLE rpt_project_target (
    _ingested_at DateTime64(3) DEFAULT now64(3), id String, project_id String, beneficiary_type LowCardinality(String),
    total_no Int64, target_no Int64, is_deleted Bool, last_modified_time Int64
) ENGINE = ReplacingMergeTree(last_modified_time) ORDER BY id;

CREATE TABLE stg_project_task (
    _ingested_at DateTime64(3) DEFAULT now64(3), id String, tenant_id LowCardinality(String), project_id String,
    project_beneficiary_client_reference_id String, additional_details String, client_created_time Int64,
    last_modified_time Int64, is_deleted Bool, status LowCardinality(String)
) ENGINE = ReplacingMergeTree(last_modified_time) ORDER BY id;

INSERT INTO rpt_project (id, tenant_id, name, project_type, start_date, end_date, project_hierarchy, last_modified_time, is_deleted) VALUES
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

INSERT INTO rpt_project_address (id, tenant_id, project_id, boundary, boundary_type) VALUES
    ('an0', 'north', 'n0', 'N_LAND', 'Country'), ('an1', 'north', 'n1', 'N_P1', 'State'),
    ('and1', 'north', 'nd1', 'N_D1', 'LGA'), ('and2', 'north', 'nd2', 'N_D2', 'LGA'),
    ('ana11', 'north', 'na11', 'N_A11', 'Ward'), ('ana12', 'north', 'na12', 'N_A12', 'Ward'),
    ('ana21', 'north', 'na21', 'N_A21', 'Ward'), ('anx', 'north', 'nx', 'N_DX', 'LGA'),
    ('ane0', 'north', 'ne0', 'N_LAND', 'Country'),
    ('as0', 'south', 's0', 'S_LAND', 'Country'), ('as1', 'south', 's1', 'S_P1', 'State'), ('as2', 'south', 's2', 'S_P2', 'State');

INSERT INTO rpt_project_target (id, project_id, beneficiary_type, total_no, target_no, is_deleted, last_modified_time) VALUES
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

INSERT INTO rpt_project (id, tenant_id, name, project_type, start_date, end_date, project_hierarchy, last_modified_time, is_deleted) VALUES
    ('m0', 'north', 'North small campaign', 'TYPE-B', 1767225600000, 0, '', 1, false),
    ('m1', 'north', 'North small campaign', 'TYPE-B', 1767225600000, 0, 'm0.m1', 1, false);

INSERT INTO rpt_project_address (id, tenant_id, project_id, boundary, boundary_type) VALUES
    ('am0', 'north', 'm0', 'M_LAND', 'Country'), ('am1', 'north', 'm1', 'N_P1', 'State');

INSERT INTO stg_project_task (id, tenant_id, project_id, project_beneficiary_client_reference_id, additional_details, client_created_time, last_modified_time, is_deleted, status)
SELECT concat('m1-', toString(number)), 'north', 'm1', concat('m1-', toString(number)), '', 1767312000000, 1, false, 'ADMINISTRATION_SUCCESS' FROM numbers(2);

INSERT INTO rpt_project (id, tenant_id, name, project_type, project_hierarchy, last_modified_time, is_deleted) VALUES
    ('CTX-A', 'tenant.a', 'Campaign A', 'SMC', '', 1, false),
    ('A1', 'tenant.a', 'Campaign A', 'SMC', 'CTX-A.A1', 1, false),
    ('A11', 'tenant.a', 'Campaign A', 'SMC', 'CTX-A.A1.A11', 1, false),
    ('A111', 'tenant.a', 'Campaign A', 'SMC', 'CTX-A.A1.A11.A111', 1, false),
    ('A112', 'tenant.a', 'Campaign A', 'SMC', 'CTX-A.A1.A11.A112', 1, false),
    ('A12', 'tenant.a', 'Campaign A', 'SMC', 'CTX-A.A1.A12', 1, false),
    ('A121', 'tenant.a', 'Campaign A', 'SMC', 'CTX-A.A1.A12.A121', 1, false);

INSERT INTO rpt_project_address (id, tenant_id, project_id, boundary, boundary_type) VALUES
    ('aA', 'tenant.a', 'CTX-A', 'BND_COUNTRY_A', 'Country'), ('aA1', 'tenant.a', 'A1', 'BND_PROVINCE_A1', 'State'),
    ('aA11', 'tenant.a', 'A11', 'BND_DISTRICT_A1', 'LGA'), ('aA111', 'tenant.a', 'A111', 'BND_POST_A1_1', 'Ward'),
    ('aA112', 'tenant.a', 'A112', 'BND_POST_A1_2', 'Ward'), ('aA12', 'tenant.a', 'A12', 'BND_DISTRICT_A2', 'LGA'),
    ('aA121', 'tenant.a', 'A121', 'BND_POST_A2_1', 'Ward');

INSERT INTO stg_project_task (id, tenant_id, project_id, project_beneficiary_client_reference_id, additional_details, client_created_time, last_modified_time, is_deleted, status) VALUES
    ('n12-gone', 'north', 'na12', 'n12-gone', '{"fields":[{"key":"cycleIndex","value":"01"}]}', 1767312000000, 1, false, 'ADMINISTRATION_SUCCESS'),
    ('n12-changed', 'north', 'na12', 'n12-changed', '{"fields":[{"key":"cycleIndex","value":"01"}]}', 1767312000000, 1, false, 'ADMINISTRATION_SUCCESS'),
    ('n12-again', 'north', 'na12', 'n12-0', '{"fields":[{"key":"note","value":"02"}, {"key": "cycleIndex", "value": "01"}]}', 1767398400000, 1, false, 'ADMINISTRATION_SUCCESS'),
    ('n12-no-cycle', 'north', 'na12', 'n12-9', '{"fields":[]}', 1767312000000, 1, false, 'ADMINISTRATION_SUCCESS');
INSERT INTO stg_project_task (id, tenant_id, project_id, project_beneficiary_client_reference_id, additional_details, client_created_time, last_modified_time, is_deleted, status) VALUES
    ('n12-gone', 'north', 'na12', 'n12-gone', '{"fields":[{"key":"cycleIndex","value":"01"}]}', 1767312000000, 2, true, 'ADMINISTRATION_SUCCESS'),
    ('n12-changed', 'north', 'na12', 'n12-changed', '{"fields":[{"key":"cycleIndex","value":"01"}]}', 1767312000000, 2, false, 'BENEFICIARY_REFUSED');
INSERT INTO rpt_project_target (id, project_id, beneficiary_type, total_no, target_no, is_deleted, last_modified_time) VALUES
    ('ta21', 'na21', 'INDIVIDUAL', 0, 10, false, 2);

CREATE TABLE stg_task_resource (
    _ingested_at DateTime64(3) DEFAULT now64(3), id String, tenant_id LowCardinality(String), task_id String,
    quantity Float64, is_deleted Bool, last_modified_time Int64
) ENGINE = ReplacingMergeTree(last_modified_time) ORDER BY (tenant_id, id);

INSERT INTO stg_task_resource (id, tenant_id, task_id, quantity, is_deleted, last_modified_time)
SELECT concat('r-', id), tenant_id, id, 2, false, 1 FROM stg_project_task FINAL WHERE startsWith(id, 'n')
UNION ALL SELECT 'r-extra', 'north', 'n11-c1-0', 1, false, 1
UNION ALL SELECT 'r-deleted', 'north', 'n11-c1-0', 50, true, 1
UNION ALL SELECT 'r-other-tenant', 'south', 'n11-c1-0', 70, false, 1;

INSERT INTO rpt_combined_child_report (root_project_id, tenant_id, project_id, cycle_index, event_date, project_beneficiary_client_reference_id,
    administered_quantity, statuses)
SELECT any(p.root), t.tenant_id, t.project_id, toUInt8(toInt64OrZero(extract(t.additional_details, '"cycleIndex"[ ]*,[ ]*"value"[ ]*:[ ]*"([0-9]+)'))) AS cycle,
       min(toDate32(fromUnixTimestamp64Milli(t.client_created_time, 'UTC'))), t.project_beneficiary_client_reference_id,
       toInt64(sumIf(r.quantity, t.status = 'ADMINISTRATION_SUCCESS')), groupUniqArray(t.status)
FROM (SELECT * FROM stg_project_task FINAL WHERE NOT is_deleted) AS t
INNER JOIN (SELECT id, if(project_hierarchy = '', id, splitByChar('.', project_hierarchy)[1]) AS root FROM rpt_project) AS p ON p.id = t.project_id
LEFT JOIN (SELECT tenant_id, task_id, sum(quantity) AS quantity FROM stg_task_resource FINAL WHERE NOT is_deleted GROUP BY tenant_id, task_id) AS r
    ON r.tenant_id = t.tenant_id AND r.task_id = t.id
GROUP BY t.tenant_id, t.project_id, cycle, t.project_beneficiary_client_reference_id;
