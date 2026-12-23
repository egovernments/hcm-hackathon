CREATE TABLE rpt_combined_child_report (
    tenant_id LowCardinality(String),
    campaign_number LowCardinality(String),
    project_id LowCardinality(String),
    project_name LowCardinality(String),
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
    cycle_index UInt8,
    event_date Date32,
    last_task_date Date32,
    project_beneficiary_client_reference_id String,
    individual_client_reference_id String,
    unique_beneficiary_id String,
    household_client_reference_id String,
    head_individual_client_reference_id String,
    registration_date Date32,
    registered_by_user_name LowCardinality(String),
    registered_by_name LowCardinality(String),
    user_name LowCardinality(String),
    name_of_user LowCardinality(String),
    age UInt32,
    gender LowCardinality(String),
    product_name LowCardinality(String),
    last_dose_date Date32,
    administered_quantity Int64,
    delivered_quantity Int64,
    re_administered_tasks UInt32,
    re_administered_quantity Int64,
    statuses Array(LowCardinality(String)),
    is_ineligible UInt8,
    is_referred UInt8,
    is_refused UInt8,
    is_closed_household UInt8,
    task_rows UInt32
) ENGINE = MergeTree ORDER BY (tenant_id, campaign_number);

CREATE TABLE rpt_stock_movements (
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
    record_id String,
    project_id String,
    record_date Date32,
    created_at DateTime64(3, 'UTC'),
    synced_at DateTime64(3, 'UTC'),
    cycle_index UInt8,
    event_type LowCardinality(String),
    entry_type LowCardinality(String),
    status LowCardinality(String),
    reason LowCardinality(String),
    product_name LowCardinality(String),
    quantity Int64,
    waybill_number String,
    sender_id LowCardinality(String),
    sender_name LowCardinality(String),
    sender_type LowCardinality(String),
    receiver_id LowCardinality(String),
    receiver_name LowCardinality(String),
    receiver_type LowCardinality(String),
    user_id String,
    user_name LowCardinality(String),
    name_of_user LowCardinality(String),
    role LowCardinality(String)
) ENGINE = MergeTree ORDER BY (tenant_id, campaign_number);

CREATE TABLE rpt_stock_holder_totals (
    tenant_id LowCardinality(String),
    campaign_number LowCardinality(String),
    holder_id LowCardinality(String),
    holder_type LowCardinality(String),
    holder_name LowCardinality(String),
    supplier_name LowCardinality(String),
    product_name LowCardinality(String),
    level_one_code LowCardinality(String),
    level_two_code LowCardinality(String),
    level_three_code LowCardinality(String),
    level_four_code LowCardinality(String),
    level_five_code LowCardinality(String),
    level_six_code LowCardinality(String),
    level_seven_code LowCardinality(String),
    level_eight_code LowCardinality(String),
    level_nine_code LowCardinality(String),
    received Int64,
    issued Int64,
    returned_in Int64,
    returned_out Int64,
    lost Int64,
    in_transit Int64,
    records UInt64
) ENGINE = MergeTree ORDER BY (tenant_id, campaign_number);

CREATE TABLE rpt_household_registration (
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
    household_id String,
    household_ref String,
    head_individual_ref String,
    project_id String,
    cycle_index UInt8,
    member_count Int32,
    children_count Int32,
    pregnant_women_count Int32,
    required_bednets Int32,
    registration_date Date32,
    registered_at DateTime64(3, 'UTC'),
    synced_at DateTime64(3, 'UTC'),
    latitude Float64,
    longitude Float64,
    location_accuracy Float64,
    user_id String,
    user_name LowCardinality(String),
    name_of_user LowCardinality(String),
    role LowCardinality(String)
) ENGINE = MergeTree ORDER BY (tenant_id, campaign_number);

CREATE TABLE rpt_household_distribution (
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
    task_row_id String,
    household_ref String,
    project_beneficiary_ref String,
    project_id String,
    cycle_index UInt8,
    administration_status LowCardinality(String),
    is_delivered Bool,
    product_name LowCardinality(String),
    quantity Int64,
    member_count Int32,
    delivery_comments String,
    distribution_date Date32,
    distributed_at DateTime64(3, 'UTC'),
    synced_at DateTime64(3, 'UTC'),
    latitude Float64,
    longitude Float64,
    user_id String,
    user_name LowCardinality(String),
    name_of_user LowCardinality(String),
    role LowCardinality(String)
) ENGINE = MergeTree ORDER BY (tenant_id, campaign_number);

CREATE TABLE rpt_user_daily_activity (
    tenant_id LowCardinality(String),
    campaign_number LowCardinality(String),
    user_id String,
    user_name LowCardinality(String),
    name_of_user LowCardinality(String),
    activity_date Date32,
    activity LowCardinality(String),
    product_name LowCardinality(String),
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
    records UInt64,
    beneficiaries UInt64,
    quantity Int64
) ENGINE = MergeTree ORDER BY (tenant_id, campaign_number);

CREATE TABLE rpt_user_sync_status (
    tenant_id LowCardinality(String),
    campaign_number LowCardinality(String),
    user_id String,
    user_name LowCardinality(String),
    name_of_user LowCardinality(String),
    role LowCardinality(String),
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
    last_synced_at Nullable(DateTime64(3, 'UTC')),
    last_activity_date Nullable(Date32),
    records_synced UInt64,
    last_location_at Nullable(DateTime64(3, 'UTC')),
    last_latitude Nullable(Float64),
    last_longitude Nullable(Float64),
    device_type LowCardinality(String)
) ENGINE = MergeTree ORDER BY (tenant_id, campaign_number);

CREATE TABLE rpt_registration_minute_counts (
    tenant_id LowCardinality(String),
    campaign_number LowCardinality(String),
    user_id String,
    user_name LowCardinality(String),
    minute DateTime('UTC'),
    hierarchy_type LowCardinality(String),
    level_one_code LowCardinality(String),
    level_two_code LowCardinality(String),
    level_three_code LowCardinality(String),
    level_four_code LowCardinality(String),
    level_five_code LowCardinality(String),
    level_six_code LowCardinality(String),
    households UInt64
) ENGINE = MergeTree ORDER BY (tenant_id, campaign_number);

CREATE TABLE rpt_registration_location_cells (
    tenant_id LowCardinality(String),
    campaign_number LowCardinality(String),
    user_id String,
    user_name LowCardinality(String),
    cell_lat Int64,
    cell_lon Int64,
    centre_latitude Float64,
    centre_longitude Float64,
    level_two_code LowCardinality(String),
    level_three_code LowCardinality(String),
    level_four_code LowCardinality(String),
    level_five_code LowCardinality(String),
    level_six_code LowCardinality(String),
    households UInt64
) ENGINE = MergeTree ORDER BY (tenant_id, campaign_number);

CREATE TABLE stg_individual (
    tenant_id LowCardinality(String),
    client_reference_id String,
    given_name String,
    family_name String,
    date_of_birth Date32,
    gender LowCardinality(String),
    mobile_number String,
    row_version Int64,
    is_deleted Bool
) ENGINE = MergeTree ORDER BY (tenant_id, client_reference_id);

INSERT INTO stg_individual VALUES
    ('tenant.a', 'IND-1', 'Synthetic Child First', '', '2022-01-10', 'FEMALE', '', 1, false),
    ('tenant.a', 'IND-1', 'Synthetic Child Latest', '', '2022-01-10', 'FEMALE', '', 2, false),
    ('tenant.a', 'IND-H1', 'Synthetic Head', '', '1990-05-01', 'MALE', 'TEST-MOBILE-1', 1, false),
    ('tenant.b', 'IND-1', 'Other Tenant Child', '', '2021-01-01', 'MALE', '', 9, false);

INSERT INTO rpt_combined_child_report (tenant_id, campaign_number, hierarchy_type, level_one_code, level_two_code,
    level_three_code, level_four_code, cycle_index, event_date, project_beneficiary_client_reference_id,
    individual_client_reference_id, unique_beneficiary_id, household_client_reference_id, head_individual_client_reference_id,
    registration_date, user_name, name_of_user, age, gender, product_name, administered_quantity, statuses) VALUES
    ('tenant.a', 'CTX-A', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_1', 1, '2026-03-02', 'PB-1', 'IND-1', 'BEN-1', 'HH-1', 'IND-H1', '2026-03-01', 'user-a1', 'Synthetic User A1', 30, 'FEMALE', 'PRODUCT_X', 1, ['ADMINISTRATION_SUCCESS']),
    ('tenant.a', 'CTX-A', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_1', 2, '2026-04-02', 'PB-1', 'IND-1', 'BEN-1', 'HH-1', 'IND-H1', '2026-03-01', 'user-a1', 'Synthetic User A1', 31, 'FEMALE', 'PRODUCT_X', 1, ['ADMINISTRATION_SUCCESS', 'VISITED']),
    ('tenant.a', 'CTX-A', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_2', 1, '2026-03-03', 'PB-2', 'IND-2', 'BEN-2', 'HH-1', 'IND-H1', '2026-03-01', 'user-a1', 'Synthetic User A1', 40, 'MALE', 'PRODUCT_Y', 0, ['BENEFICIARY_REFUSED']),
    ('tenant.a', 'CTX-A', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A2', 'BND_POST_A2_1', 1, '2026-03-02', 'PB-3', 'IND-3', 'BEN-3', 'HH-2', '', '2026-03-01', 'user-a2', 'Synthetic User A2', 20, 'MALE', 'PRODUCT_X', 1, ['ADMINISTRATION_SUCCESS']),
    ('tenant.a', 'CTX-A', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A2', 'BND_DISTRICT_A3', '', 1, '2026-03-05', 'PB-4', 'IND-4', 'BEN-4', 'HH-3', '', '2026-03-01', 'user-a3', 'Synthetic User A3', 25, 'FEMALE', 'PRODUCT_X', 1, ['ADMINISTRATION_SUCCESS']),
    ('tenant.a', 'CTX-B', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_1', 1, '2026-03-02', 'PB-5', 'IND-5', 'BEN-5', 'HH-5', '', '2026-03-01', 'user-b1', 'Synthetic User B1', 25, 'FEMALE', 'PRODUCT_X', 1, ['ADMINISTRATION_SUCCESS']),
    ('tenant.b', 'CTX-A', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_1', 1, '2026-03-02', 'PB-6', 'IND-1', 'BEN-6', 'HH-6', '', '2026-03-01', 'user-x1', 'Synthetic User X1', 25, 'FEMALE', 'PRODUCT_X', 1, ['ADMINISTRATION_SUCCESS']);

INSERT INTO rpt_household_registration (tenant_id, campaign_number, hierarchy_type, level_one_code, level_two_code,
    level_three_code, level_four_code, household_id, household_ref, head_individual_ref, cycle_index, member_count,
    required_bednets, registration_date, registered_at, latitude, longitude, user_name, name_of_user) VALUES
    ('tenant.a', 'CTX-A', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_1', 'HID-1', 'HR-1', 'IND-H1', 1, 4, 2, '2026-03-01', '2026-03-01 23:30:00', 1.5, 2.5, 'reg-a1', 'Synthetic Registrar A1'),
    ('tenant.a', 'CTX-A', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A2', 'BND_POST_A2_1', 'HID-2', 'HR-2', '', 1, 3, 2, '2026-03-02', '2026-03-02 08:00:00', 1.5, 2.5, 'reg-a2', 'Synthetic Registrar A2'),
    ('tenant.a', 'CTX-B', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_1', 'HID-5', 'HR-5', '', 1, 3, 2, '2026-03-02', '2026-03-02 08:00:00', 1.5, 2.5, 'reg-b1', 'Synthetic Registrar B1'),
    ('tenant.b', 'CTX-A', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_1', 'HID-6', 'HR-1', 'IND-1', 1, 5, 3, '2026-03-01', '2026-03-01 08:00:00', 1.5, 2.5, 'reg-x1', 'Synthetic Registrar X1');

INSERT INTO rpt_household_distribution (tenant_id, campaign_number, hierarchy_type, level_one_code, level_two_code,
    level_three_code, level_four_code, task_row_id, household_ref, cycle_index, administration_status, is_delivered,
    product_name, quantity, member_count, distribution_date, distributed_at, user_name, name_of_user, role) VALUES
    ('tenant.a', 'CTX-A', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_1', 'T-1', 'HR-1', 1, 'ADMINISTRATION_SUCCESS', true, 'NET', 2, 4, '2026-03-05', '2026-03-05 09:00:00', 'dist-a1', 'Synthetic Distributor A1', 'DISTRIBUTOR'),
    ('tenant.a', 'CTX-A', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A2', 'BND_POST_A2_1', 'T-3', 'HR-1', 1, 'ADMINISTRATION_SUCCESS', true, 'NET', 5, 4, '2026-03-06', '2026-03-06 09:00:00', 'dist-a2', 'Synthetic Distributor A2', 'DISTRIBUTOR'),
    ('tenant.a', 'CTX-A', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A2', 'BND_POST_A2_1', 'T-4', 'HR-2', 1, 'ADMINISTRATION_SUCCESS', true, 'NET', 1, 3, '2026-03-06', '2026-03-06 10:00:00', 'dist-a2', 'Synthetic Distributor A2', 'DISTRIBUTOR'),
    ('tenant.b', 'CTX-A', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_1', 'T-2', 'HR-1', 1, 'ADMINISTRATION_SUCCESS', true, 'NET', 7, 5, '2026-03-05', '2026-03-05 09:00:00', 'dist-x1', 'Synthetic Distributor X1', 'DISTRIBUTOR');

INSERT INTO rpt_stock_movements (tenant_id, campaign_number, hierarchy_type, level_one_code, level_two_code,
    level_three_code, level_four_code, record_id, record_date, created_at, event_type, entry_type, status, product_name,
    quantity, waybill_number, sender_type, sender_name, receiver_type, receiver_name, user_name, name_of_user) VALUES
    ('tenant.a', 'CTX-A', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_1', 'S-1', '2026-03-01', '2026-03-01 23:30:00', 'RECEIVED', 'ISSUED', 'ACCEPTED', 'PRODUCT_X', 100, 'WB-1', 'WAREHOUSE', 'Synthetic Store', 'STAFF', 'Synthetic Staff One', 'store-a1', 'Synthetic Keeper A1'),
    ('tenant.a', 'CTX-A', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_2', 'S-2', '2026-03-10', '2026-03-10 08:00:00', 'DISPATCHED', 'ISSUED', 'ACCEPTED', 'PRODUCT_Y', 50, 'WB-2', 'STAFF', 'Synthetic Staff Two', 'WAREHOUSE', 'Synthetic Store', 'store-a1', 'Synthetic Keeper A1'),
    ('tenant.a', 'CTX-A', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A2', 'BND_POST_A2_1', 'S-3', '2026-03-05', '2026-03-05 08:00:00', 'RECEIVED', 'ISSUED', 'ACCEPTED', 'PRODUCT_X', 70, 'WB-3', 'WAREHOUSE', 'Synthetic Store', 'WAREHOUSE', 'Synthetic Depot', 'store-a2', 'Synthetic Keeper A2'),
    ('tenant.a', 'CTX-B', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_1', 'S-4', '2026-03-05', '2026-03-05 08:00:00', 'RECEIVED', 'ISSUED', 'ACCEPTED', 'PRODUCT_X', 9, 'WB-4', 'WAREHOUSE', 'Synthetic Store', 'WAREHOUSE', 'Synthetic Depot', 'store-b1', 'Synthetic Keeper B1');

INSERT INTO rpt_user_sync_status (tenant_id, campaign_number, user_id, user_name, name_of_user, role, hierarchy_type,
    level_one_code, level_two_code, level_three_code, last_synced_at, last_activity_date, records_synced,
    last_latitude, last_longitude, device_type) VALUES
    ('tenant.a', 'CTX-A', 'U-1', 'user-a1', 'Synthetic User A1', 'DISTRIBUTOR', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', '2026-03-02 10:00:00', '2026-03-02', 12, 1.5, 2.5, 'ANDROID'),
    ('tenant.a', 'CTX-A', 'U-2', 'user-a2', 'Synthetic User A2', 'DISTRIBUTOR', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A2', NULL, NULL, 0, NULL, NULL, 'ANDROID');

INSERT INTO rpt_stock_holder_totals (tenant_id, campaign_number, holder_id, holder_type, holder_name, supplier_name,
    product_name, level_one_code, level_two_code, level_three_code, level_four_code, received, issued, returned_in,
    returned_out, lost, in_transit, records) VALUES
    ('tenant.a', 'CTX-A', 'H-1', 'Health Facility', 'Synthetic Facility One', '', 'PRODUCT_X', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_1', 100, 60, 5, 10, 2, 3, 1),
    ('tenant.a', 'CTX-A', 'H-2', 'STAFF', 'Synthetic Staff Two', 'Synthetic Facility One', 'PRODUCT_X', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_2', 50, 0, 0, 0, 1, 0, 1),
    ('tenant.a', 'CTX-A', 'H-3', 'WAREHOUSE', 'Synthetic Depot', '', 'PRODUCT_X', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A2', 'BND_POST_A2_1', 10, 20, 0, 0, 0, 0, 1),
    ('tenant.a', 'CTX-B', 'H-4', 'WAREHOUSE', 'Synthetic Depot', '', 'PRODUCT_X', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_1', 999, 0, 0, 0, 0, 0, 1),
    ('tenant.b', 'CTX-A', 'H-5', 'WAREHOUSE', 'Synthetic Depot', '', 'PRODUCT_X', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_1', 777, 0, 0, 0, 0, 0, 1);

INSERT INTO rpt_household_distribution (tenant_id, campaign_number, hierarchy_type, level_one_code, level_two_code,
    level_three_code, level_four_code, task_row_id, household_ref, cycle_index, administration_status, is_delivered,
    product_name, quantity, member_count, distribution_date, distributed_at, user_name, name_of_user, role) VALUES
    ('tenant.a', 'CTX-B', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_1', 'T-5', 'HR-5', 1, 'ADMINISTRATION_SUCCESS', true, 'NET', 3, 3, '2026-03-05', '2026-03-05 09:00:00', 'dist-b1', 'Synthetic Distributor B1', 'DISTRIBUTOR');

INSERT INTO rpt_user_daily_activity (tenant_id, campaign_number, user_id, user_name, name_of_user, activity_date, activity,
    product_name, hierarchy_type, level_one_code, level_two_code, level_three_code, level_four_code, records,
    beneficiaries, quantity) VALUES
    ('tenant.a', 'CTX-A', 'U-1', 'user-a1', 'Synthetic User A1', '2026-03-02', 'ADMINISTERED', 'PRODUCT_X', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_1', 5, 5, 5),
    ('tenant.a', 'CTX-A', 'U-1', 'user-a1', 'Synthetic User A1', '2026-03-02', 'ADMINISTERED', 'PRODUCT_Y', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_1', 2, 2, 2),
    ('tenant.a', 'CTX-A', 'U-1', 'user-a1', 'Synthetic User A1', '2026-03-03', 'ADMINISTERED', 'PRODUCT_X', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_1', 4, 4, 4),
    ('tenant.a', 'CTX-A', 'U-2', 'user-a2', 'Synthetic User A2', '2026-03-03', 'ADMINISTERED', 'PRODUCT_X', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A2', 'BND_POST_A2_1', 7, 7, 7),
    ('tenant.a', 'CTX-B', 'U-9', 'user-b1', 'Synthetic User B1', '2026-03-04', 'ADMINISTERED', 'PRODUCT_X', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_1', 50, 50, 50),
    ('tenant.b', 'CTX-A', 'U-8', 'user-x1', 'Synthetic User X1', '2026-03-05', 'ADMINISTERED', 'PRODUCT_X', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_1', 60, 60, 60);

CREATE TABLE dm_targets_base (
    tenant_id LowCardinality(String), campaign_number LowCardinality(String), target_type LowCardinality(String),
    hierarchy_type LowCardinality(String), level_one_code LowCardinality(String), level_two_code LowCardinality(String),
    level_three_code LowCardinality(String), level_four_code LowCardinality(String), level_five_code LowCardinality(String),
    level_six_code LowCardinality(String), level_seven_code LowCardinality(String), level_eight_code LowCardinality(String),
    level_nine_code LowCardinality(String), node_level UInt8, target_population Int64, target_per_day Int64,
    start_date Date, end_date Date, total_days Int32
) ENGINE = MergeTree ORDER BY (tenant_id, campaign_number);

INSERT INTO dm_targets_base (tenant_id, campaign_number, target_type, hierarchy_type, level_one_code, level_two_code,
    level_three_code, level_four_code, node_level, target_population) VALUES
    ('tenant.a', 'CTX-A', 'INDIVIDUAL', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', '', '', 2, 30),
    ('tenant.a', 'CTX-A', 'INDIVIDUAL', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A2', '', '', 2, 5),
    ('tenant.a', 'CTX-A', 'INDIVIDUAL', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', '', 3, 10),
    ('tenant.a', 'CTX-A', 'INDIVIDUAL', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A2', '', 3, 20),
    ('tenant.a', 'CTX-A', 'INDIVIDUAL', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A2', 'BND_DISTRICT_A3', '', 3, 5),
    ('tenant.a', 'CTX-A', 'INDIVIDUAL', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_1', 4, 10),
    ('tenant.a', 'CTX-A', 'INDIVIDUAL', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_2', 4, 0),
    ('tenant.a', 'CTX-A', 'INDIVIDUAL', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A2', 'BND_POST_A2_1', 4, 20),
    ('tenant.a', 'CTX-A', 'HOUSEHOLD', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', '', 3, 500),
    ('tenant.a', 'CTX-B', 'INDIVIDUAL', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', '', 3, 900),
    ('tenant.b', 'CTX-A', 'INDIVIDUAL', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', '', 3, 800);

CREATE TABLE dm_smc_administered_by_beneficiary (
    tenant_id LowCardinality(String), campaign_number LowCardinality(String), hierarchy_type LowCardinality(String),
    level_one_code LowCardinality(String), level_two_code LowCardinality(String), level_three_code LowCardinality(String),
    level_four_code LowCardinality(String), level_five_code LowCardinality(String), level_six_code LowCardinality(String),
    level_seven_code LowCardinality(String), level_eight_code LowCardinality(String), level_nine_code LowCardinality(String),
    event_date Date32, administration_status LowCardinality(String), delivered_to LowCardinality(String),
    is_delivered Bool, gender LowCardinality(String), age UInt32, cycle_index UInt8,
    administered_uniq AggregateFunction(uniqExact, String, UInt8, String, String),
    administered_count UInt64, task_rows UInt64, resource_quantity_sum Int64
) ENGINE = AggregatingMergeTree ORDER BY (tenant_id, campaign_number, level_one_code, level_two_code, level_three_code,
    level_four_code, event_date, administration_status, delivered_to, cycle_index);

INSERT INTO dm_smc_administered_by_beneficiary (tenant_id, campaign_number, hierarchy_type, level_one_code, level_two_code,
    level_three_code, level_four_code, event_date, administration_status, delivered_to, cycle_index, administered_uniq,
    resource_quantity_sum)
SELECT tenant, campaign, 'ADMIN', 'BND_COUNTRY_A', province, district, post, toDate32(day), status, 'INDIVIDUAL',
    cycle, uniqExactState(child, cycle, '', ''), sum(quantity)
FROM values('tenant String, campaign String, province String, district String, post String, day String, status String, cycle UInt8, child String, quantity Int64',
    ('tenant.a', 'CTX-A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_1', '2026-03-02', 'ADMINISTRATION_SUCCESS', 1, 'IND-1', 1),
    ('tenant.a', 'CTX-A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_1', '2026-03-03', 'ADMINISTRATION_SUCCESS', 1, 'IND-2', 2),
    ('tenant.a', 'CTX-A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_1', '2026-04-02', 'ADMINISTRATION_SUCCESS', 2, 'IND-1', 1),
    ('tenant.a', 'CTX-A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_1', '2026-03-02', 'BENEFICIARY_REFUSED', 1, 'IND-9', 0),
    ('tenant.a', 'CTX-A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_2', '2026-03-02', 'ADMINISTRATION_SUCCESS', 1, 'IND-7', 1),
    ('tenant.a', 'CTX-A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A2', 'BND_POST_A2_1', '2026-03-02', 'ADMINISTRATION_SUCCESS', 1, 'IND-3', 1),
    ('tenant.a', 'CTX-A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A2', 'BND_POST_A2_1', '2026-03-04', 'ADMINISTRATION_SUCCESS', 1, 'IND-3', 1),
    ('tenant.a', 'CTX-A', 'BND_PROVINCE_A2', 'BND_DISTRICT_A3', '', '2026-03-05', 'ADMINISTRATION_SUCCESS', 1, 'IND-4', 1),
    ('tenant.a', 'CTX-B', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_1', '2026-03-02', 'ADMINISTRATION_SUCCESS', 1, 'IND-50', 1),
    ('tenant.b', 'CTX-A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_1', '2026-03-02', 'ADMINISTRATION_SUCCESS', 1, 'IND-60', 1))
GROUP BY tenant, campaign, province, district, post, day, status, cycle;

INSERT INTO rpt_household_registration (tenant_id, campaign_number, hierarchy_type, level_one_code, level_two_code,
    level_three_code, level_four_code, household_id, household_ref, head_individual_ref, cycle_index, member_count,
    required_bednets, registration_date, registered_at, latitude, longitude, user_name, name_of_user) VALUES
    ('tenant.a', 'CTX-B', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_1', 'HID-7', 'HR-7', '', 1, 5, 3, '2026-03-04', '2026-03-04 08:00:00', 1.5, 2.5, 'reg-b1', 'Synthetic Registrar B1'),
    ('tenant.a', 'CTX-B', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_B1', 'BND_DISTRICT_B1', 'BND_POST_B1_1', 'HID-8', 'HR-8', '', 1, 2, 1, '2026-03-02', '2026-03-02 08:00:00', 1.5, 2.5, 'reg-b2', 'Synthetic Registrar B2');

INSERT INTO rpt_household_distribution (tenant_id, campaign_number, hierarchy_type, level_one_code, level_two_code,
    level_three_code, level_four_code, task_row_id, household_ref, cycle_index, administration_status, is_delivered,
    product_name, quantity, member_count, distribution_date, distributed_at, user_name, name_of_user, role) VALUES
    ('tenant.a', 'CTX-B', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_B1', 'BND_DISTRICT_B1', 'BND_POST_B1_1', 'T-8', 'HR-8', 1, 'BENEFICIARY_REFUSED', false, 'NET', 1, 2, '2026-03-06', '2026-03-06 09:00:00', 'dist-b2', 'Synthetic Distributor B2', 'DISTRIBUTOR'),
    ('tenant.a', 'CTX-B', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_B1', 'BND_DISTRICT_B1', 'BND_POST_B1_1', 'T-9', 'HR-8', 1, 'ADMINISTRATION_SUCCESS', true, 'NET', 1, 2, '2026-03-06', '2026-03-06 10:00:00', 'dist-b2', 'Synthetic Distributor B2', 'DISTRIBUTOR');

INSERT INTO rpt_registration_minute_counts (tenant_id, campaign_number, user_id, user_name, minute, hierarchy_type,
    level_one_code, level_two_code, level_three_code, level_four_code, households) VALUES
    ('tenant.a', 'CTX-A', 'U-1', 'user-a1', '2026-03-02 08:00:00', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_1', 4),
    ('tenant.a', 'CTX-A', 'U-1', 'user-a1', '2026-03-02 08:01:00', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_1', 1),
    ('tenant.a', 'CTX-A', 'U-1', 'user-a1', '2026-03-02 20:00:00', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_1', 1),
    ('tenant.a', 'CTX-A', 'U-1', 'user-a1', '2026-03-03 09:00:00', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_1', 3),
    ('tenant.a', 'CTX-A', 'U-2', 'user-a2', '2026-03-02 10:00:00', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A2', 'BND_POST_A2_1', 2),
    ('tenant.b', 'CTX-A', 'U-1', 'user-x1', '2026-03-02 10:00:00', 'ADMIN', 'BND_COUNTRY_A', 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_1', 100);

INSERT INTO rpt_registration_location_cells (tenant_id, campaign_number, user_id, user_name, cell_lat, cell_lon,
    centre_latitude, centre_longitude, level_two_code, level_three_code, level_four_code, households) VALUES
    ('tenant.a', 'CTX-A', 'U-1', 'user-a1', 1, 1, 1.25, 2.5, 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_1', 5),
    ('tenant.a', 'CTX-A', 'U-1', 'user-a1', 1, 2, 1.5, 2.75, 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_1', 3),
    ('tenant.a', 'CTX-A', 'U-1', 'user-a1', 9, 9, 3.5, 4.5, 'BND_PROVINCE_A1', 'BND_DISTRICT_A2', 'BND_POST_A2_1', 6),
    ('tenant.a', 'CTX-A', 'U-2', 'user-a2', 5, 5, 3.25, 4.25, 'BND_PROVINCE_A1', 'BND_DISTRICT_A2', 'BND_POST_A2_1', 2),
    ('tenant.b', 'CTX-A', 'U-1', 'user-x1', 1, 1, 1.25, 2.5, 'BND_PROVINCE_A1', 'BND_DISTRICT_A1', 'BND_POST_A1_1', 50);
