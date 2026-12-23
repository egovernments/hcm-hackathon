-- The real definitions of the tables the engine reads, so that a wrong column or type fails a test.
-- Copied from the pipeline's ClickHouse DDL (05_silver_tables.sql, 07_mart_tables.sql) at the commit pinned as
-- UPSTREAM_DDL_SHA in utilities/airflow-dags/hcm_analytics_deploy/build.sh. Copy again when that commit changes.
DROP TABLE IF EXISTS project_task_entity;
CREATE TABLE project_task_entity (
    id                                      String,
    task_id                                 String,
    task_type                               LowCardinality(String),
    status                                  LowCardinality(String),
    tenant_id                               LowCardinality(String),
    administration_status                   LowCardinality(String),
    client_reference_id                     String,
    task_client_reference_id                String,
    project_beneficiary_client_reference_id String,
    created_by                              String,
    last_modified_by                        String,
    created_time                            Int64,
    last_modified_time                      Int64,
    product_variant                         String,
    product_name                            String,
    quantity                                Int64,
    delivered_to                            String,
    is_delivered                            Bool,
    delivery_comments                       String,
    household_id                            String,
    member_count                            Int32,
    individual_id                           String,
    user_name                               LowCardinality(String),
    name_of_user                            LowCardinality(String),
    role                                    LowCardinality(String),
    joined_role                             LowCardinality(String) DEFAULT role,
    user_address                            String,
    latitude                                Float64,
    longitude                               Float64,
    location_accuracy                       Float64,
    boundary_code                           LowCardinality(String),
    geo_point                               String,
    level_one_code                      LowCardinality(String),
    level_two_code                      LowCardinality(String),
    level_three_code                    LowCardinality(String),
    level_four_code                     LowCardinality(String),
    level_five_code                     LowCardinality(String),
    level_six_code                      LowCardinality(String),
    level_seven_code                    LowCardinality(String),
    level_eight_code                    LowCardinality(String),
    level_nine_code                     LowCardinality(String),
    hierarchy_type                      LowCardinality(String),
    synced_time_stamp                       DateTime64(3, 'UTC'),
    synced_date                             Date32,
    synced_time                             Int64,
    task_dates                              Date32,
    additional_details                      String,
    project_id                              String,
    project_type                            LowCardinality(String),
    project_type_id                         String,
    project_name                            String,
    campaign_number                         LowCardinality(String),
    campaign_id                             LowCardinality(String),
    INDEX idx_pt_entity_geo (campaign_number,  level_two_code, level_three_code, level_four_code, level_five_code, level_six_code, administration_status) TYPE set(0) GRANULARITY 1,
    INDEX idx_pt_entity_task_dates (campaign_number, task_dates) TYPE minmax GRANULARITY 1,
    INDEX idx_pt_entity_synced_time (synced_time_stamp) TYPE minmax GRANULARITY 1
)
ENGINE = ReplacingMergeTree(last_modified_time)
ORDER BY (tenant_id, id)
SETTINGS index_granularity = 8192;
DROP TABLE IF EXISTS dm_targets_base;
CREATE TABLE dm_targets_base (
    tenant_id                   LowCardinality(String),
    campaign_number             LowCardinality(String),
    target_type                 LowCardinality(String),
    hierarchy_type              LowCardinality(String),
    level_one_code                      LowCardinality(String),
    level_two_code                      LowCardinality(String),
    level_three_code                    LowCardinality(String),
    level_four_code                     LowCardinality(String),
    level_five_code                     LowCardinality(String),
    level_six_code                      LowCardinality(String),
    level_seven_code                    LowCardinality(String),
    level_eight_code                    LowCardinality(String),
    level_nine_code                     LowCardinality(String),
    node_level                  UInt8,
    target_population           Int64,
    target_per_day              Int64,
    start_date                  Date,
    end_date                    Date,
    total_days                  Int32,
    INDEX idx_dm_tb_geo (level_two_code, level_three_code, level_four_code, level_five_code, level_six_code) TYPE set(0) GRANULARITY 1
)
ENGINE = MergeTree
ORDER BY (tenant_id, campaign_number, target_type, node_level)
SETTINGS index_granularity = 8192;
DROP TABLE IF EXISTS dm_missed_children_daily_by_node;
CREATE TABLE dm_missed_children_daily_by_node (
    tenant_id                   LowCardinality(String),
    campaign_number             LowCardinality(String),
    hierarchy_type              LowCardinality(String),
    level_one_code                      LowCardinality(String),
    level_two_code                      LowCardinality(String),
    level_three_code                    LowCardinality(String),
    level_four_code                     LowCardinality(String),
    level_five_code                     LowCardinality(String),
    level_six_code                      LowCardinality(String),
    level_seven_code                    LowCardinality(String),
    level_eight_code                    LowCardinality(String),
    level_nine_code                     LowCardinality(String),
    node_level                  UInt8,
    code                        LowCardinality(String),
    event_date                  Date32,
    campaign_day                UInt16,
    children_missed_on_day          UInt64,
    children_reached_on_day         UInt64,
    children_missed_cumulative      UInt64,
    children_reached_cumulative     UInt64,
    children_outstanding            UInt64,
    repeat_miss_records_on_day      UInt64,
    refreshed_at                DateTime,
    INDEX idx_dm_mcd_geo (level_two_code, level_three_code, level_four_code, level_five_code, level_six_code) TYPE set(0) GRANULARITY 1
)
ENGINE = MergeTree
ORDER BY (tenant_id, campaign_number, node_level, code, event_date)
SETTINGS index_granularity = 8192;
DROP TABLE IF EXISTS dm_cdd_sync_hourly;
CREATE TABLE dm_cdd_sync_hourly
(
    tenant_id            LowCardinality(String),
    campaign_number      LowCardinality(String),
    hierarchy_type       LowCardinality(String),
    level_one_code       LowCardinality(String),
    level_two_code       LowCardinality(String),
    level_three_code     LowCardinality(String),
    level_four_code      LowCardinality(String),
    level_five_code      LowCardinality(String),
    level_six_code       LowCardinality(String),
    level_seven_code     LowCardinality(String),
    level_eight_code     LowCardinality(String),
    level_nine_code      LowCardinality(String),
    role                 LowCardinality(String),
    joined_role          LowCardinality(String) DEFAULT role,
    task_dates           Date32,
    synced_hour          DateTime,
    user_name            String,
    records              UInt64
)
ENGINE = MergeTree
ORDER BY (tenant_id, campaign_number, role, synced_hour, hierarchy_type,
          level_one_code, level_two_code, level_three_code, user_name)
SETTINGS index_granularity = 8192;
DROP TABLE IF EXISTS dm_stock_transactions;
CREATE TABLE dm_stock_transactions (
    tenant_id                   LowCardinality(String),
    campaign_number             LowCardinality(String),
    hierarchy_type              LowCardinality(String),
    level_one_code                      LowCardinality(String),
    level_two_code                      LowCardinality(String),
    level_three_code                    LowCardinality(String),
    level_four_code                     LowCardinality(String),
    level_five_code                     LowCardinality(String),
    level_six_code                      LowCardinality(String),
    level_seven_code                    LowCardinality(String),
    level_eight_code                    LowCardinality(String),
    level_nine_code                     LowCardinality(String),
    product_name                LowCardinality(String),
    facility_id                 LowCardinality(String),
    facility_name               LowCardinality(String),
    facility_type               LowCardinality(String),
    transacting_facility_id     LowCardinality(String),
    transacting_facility_name   LowCardinality(String),
    transacting_facility_type   LowCardinality(String),
    event_type                  LowCardinality(String),
    reason                      LowCardinality(String),
    stock_entry_type            LowCardinality(String),
    stock_status                LowCardinality(String),
    has_original_issue          UInt8   DEFAULT 0,
    user_name                   LowCardinality(String),
    role                        LowCardinality(String),
    joined_role                 LowCardinality(String) DEFAULT role,
    task_dates                  Date32,
    quantity_sum                Int64,
    transaction_count           UInt64,
    actual_quantity_received    Int64   DEFAULT 0,
    INDEX idx_dm_stx_geo (level_two_code, level_three_code, level_four_code, level_five_code, level_six_code) TYPE set(0) GRANULARITY 1,
    INDEX idx_dm_stx_cat (facility_type, event_type, reason) TYPE set(0) GRANULARITY 1
)
ENGINE = MergeTree
ORDER BY (tenant_id, campaign_number, product_name, event_type, reason)
SETTINGS index_granularity = 8192;
