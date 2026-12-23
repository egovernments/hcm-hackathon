CREATE TABLE analytics.boundary_hierarchy_localization_dim
(
    `event_id` UUID,
    `id` String,
    `tenant_id` LowCardinality(String),
    `hierarchy_type` LowCardinality(String) DEFAULT upper(replaceRegexpOne(module, '^hcm-boundary-', '')),
    `module` LowCardinality(String),
    `code` String,
    `value` String,
    `locale` LowCardinality(String),
    `created_by` String,
    `last_modified_by` String,
    `created_date` DateTime64(3, 'UTC'),
    `last_modified_date` DateTime64(3, 'UTC')
)
ENGINE = ReplacingMergeTree(last_modified_date)
ORDER BY (tenant_id, hierarchy_type, module, locale, code)
SETTINGS index_granularity = 8192
;

CREATE TABLE analytics.device_token_entity
(
    `_ingested_at` DateTime64(3) DEFAULT now64(3),
    `id` String,
    `user_id` String,
    `device_type` LowCardinality(String),
    `tenant_id` LowCardinality(String),
    `created_by` String,
    `last_modified_by` String,
    `created_time` Int64,
    `last_modified_time` Int64,
    `facility_id` String,
    `user_roles` String,
    `user_name` LowCardinality(String),
    `role` LowCardinality(String),
    `joined_role` LowCardinality(String) DEFAULT role,
    `level_one_code` LowCardinality(String),
    `level_two_code` LowCardinality(String),
    `level_three_code` LowCardinality(String),
    `level_four_code` LowCardinality(String),
    `level_five_code` LowCardinality(String),
    `level_six_code` LowCardinality(String),
    `level_seven_code` LowCardinality(String),
    `level_eight_code` LowCardinality(String),
    `level_nine_code` LowCardinality(String),
    `hierarchy_type` LowCardinality(String),
    `task_dates` Date32,
    `synced_date` Date32,
    `project_id` String,
    `project_type` LowCardinality(String),
    `project_type_id` String,
    `project_name` String,
    `campaign_number` String,
    `campaign_id` String
)
ENGINE = ReplacingMergeTree(last_modified_time)
ORDER BY (tenant_id, id)
SETTINGS index_granularity = 8192
;

CREATE TABLE analytics.household_campaign_field
(
    `id` String,
    `key` LowCardinality(String),
    `value_type` LowCardinality(String),
    `value_string` String DEFAULT 'NOT_APPLICABLE',
    `value_number` Float64 DEFAULT 0,
    `value_date` Date32 DEFAULT '1970-01-01',
    `value_bool` Bool DEFAULT false,
    `value_array` Array(String) DEFAULT [],
    `tenant_id` LowCardinality(String),
    `campaign_number` LowCardinality(String),
    `last_modified_time` Int64
)
ENGINE = ReplacingMergeTree(last_modified_time)
ORDER BY (tenant_id, id, key)
SETTINGS index_granularity = 8192
;

CREATE TABLE analytics.household_entity
(
    `id` String,
    `tenant_id` LowCardinality(String),
    `client_reference_id` String,
    `member_count` Int32,
    `is_deleted` Bool,
    `row_version` Int32,
    `address_id` String,
    `address_latitude` Float64,
    `address_longitude` Float64,
    `address_location_accuracy` Float64,
    `address_type` LowCardinality(String),
    `address_locality` String,
    `household_additional_fields` String,
    `created_by` String,
    `last_modified_by` String,
    `created_time` Int64,
    `last_modified_time` Int64,
    `client_created_by` String,
    `client_last_modified_by` String,
    `client_created_time` Int64,
    `client_last_modified_time` Int64,
    `user_name` LowCardinality(String),
    `name_of_user` LowCardinality(String),
    `role` LowCardinality(String),
    `joined_role` LowCardinality(String) DEFAULT role,
    `user_address` String,
    `task_dates` Date32,
    `synced_date` Date32,
    `synced_time_stamp` DateTime64(3, 'UTC'),
    `level_one_code` LowCardinality(String),
    `level_two_code` LowCardinality(String),
    `level_three_code` LowCardinality(String),
    `level_four_code` LowCardinality(String),
    `level_five_code` LowCardinality(String),
    `level_six_code` LowCardinality(String),
    `level_seven_code` LowCardinality(String),
    `level_eight_code` LowCardinality(String),
    `level_nine_code` LowCardinality(String),
    `hierarchy_type` LowCardinality(String),
    `geo_point_lat` Float64,
    `geo_point_lon` Float64,
    `project_id` String,
    `project_type` LowCardinality(String),
    `project_type_id` String,
    `project_name` String,
    `campaign_number` LowCardinality(String),
    `campaign_id` LowCardinality(String),
    INDEX idx_hh_entity_geo (level_two_code, level_three_code, level_four_code, level_five_code, level_six_code) TYPE set(0) GRANULARITY 1
)
ENGINE = ReplacingMergeTree(client_last_modified_time)
ORDER BY (tenant_id, id)
SETTINGS index_granularity = 8192
;

CREATE TABLE analytics.household_member_entity
(
    `id` String,
    `tenant_id` LowCardinality(String),
    `client_reference_id` String,
    `household_id` String,
    `household_client_reference_id` String,
    `individual_id` String,
    `individual_client_reference_id` String,
    `is_head_of_household` Bool,
    `is_deleted` Bool,
    `row_version` Int32,
    `member_additional_fields` String,
    `created_by` String,
    `last_modified_by` String,
    `created_time` Int64,
    `last_modified_time` Int64,
    `client_created_by` String,
    `client_last_modified_by` String,
    `client_created_time` Int64,
    `client_last_modified_time` Int64,
    `level_one_code` LowCardinality(String),
    `level_two_code` LowCardinality(String),
    `level_three_code` LowCardinality(String),
    `level_four_code` LowCardinality(String),
    `level_five_code` LowCardinality(String),
    `level_six_code` LowCardinality(String),
    `level_seven_code` LowCardinality(String),
    `level_eight_code` LowCardinality(String),
    `level_nine_code` LowCardinality(String),
    `hierarchy_type` LowCardinality(String),
    `date_of_birth` Int64,
    `age` Int32,
    `gender` LowCardinality(String),
    `user_name` LowCardinality(String),
    `name_of_user` LowCardinality(String),
    `role` LowCardinality(String),
    `joined_role` LowCardinality(String) DEFAULT role,
    `user_address` String,
    `task_dates` Date32,
    `synced_date` Date32,
    `synced_time_stamp` DateTime64(3, 'UTC'),
    `geo_point_lat` Float64,
    `geo_point_lon` Float64,
    `boundary_code` LowCardinality(String),
    `project_id` String,
    `project_type` LowCardinality(String),
    `project_type_id` String,
    `project_name` String,
    `campaign_number` LowCardinality(String),
    `campaign_id` LowCardinality(String),
    INDEX idx_hhm_entity_geo (level_two_code, level_three_code, level_four_code, level_five_code, level_six_code) TYPE set(0) GRANULARITY 1
)
ENGINE = ReplacingMergeTree(client_last_modified_time)
ORDER BY (tenant_id, id)
SETTINGS index_granularity = 8192
;

CREATE TABLE analytics.project_beneficiary_entity
(
    `id` String,
    `tenant_id` LowCardinality(String),
    `project_id` String,
    `beneficiary_id` String,
    `beneficiary_client_reference_id` String,
    `client_reference_id` String,
    `date_of_registration` Int64,
    `tag` String,
    `is_deleted` Bool,
    `row_version` Int32,
    `beneficiary_additional_fields` String,
    `created_by` String,
    `last_modified_by` String,
    `created_time` Int64,
    `last_modified_time` Int64,
    `client_created_by` String,
    `client_last_modified_by` String,
    `client_created_time` Int64,
    `client_last_modified_time` Int64,
    `level_one_code` LowCardinality(String),
    `level_two_code` LowCardinality(String),
    `level_three_code` LowCardinality(String),
    `level_four_code` LowCardinality(String),
    `level_five_code` LowCardinality(String),
    `level_six_code` LowCardinality(String),
    `level_seven_code` LowCardinality(String),
    `level_eight_code` LowCardinality(String),
    `level_nine_code` LowCardinality(String),
    `hierarchy_type` LowCardinality(String),
    `user_name` LowCardinality(String),
    `name_of_user` LowCardinality(String),
    `role` LowCardinality(String),
    `joined_role` LowCardinality(String) DEFAULT role,
    `user_address` String,
    `task_dates` Date32,
    `synced_date` Date32,
    `synced_time_stamp` DateTime64(3, 'UTC'),
    `project_type` LowCardinality(String),
    `project_type_id` String,
    `project_name` String,
    `campaign_number` LowCardinality(String),
    `campaign_id` LowCardinality(String),
    INDEX idx_pb_entity_geo (level_two_code, level_three_code, level_four_code, level_five_code, level_six_code) TYPE set(0) GRANULARITY 1
)
ENGINE = ReplacingMergeTree(client_last_modified_time)
ORDER BY (tenant_id, id)
SETTINGS index_granularity = 8192
;

CREATE TABLE analytics.project_entity
(
    `id` String,
    `tenant_id` LowCardinality(String),
    `project_number` String,
    `reference_id` String,
    `created_by` String,
    `created_time` Int64,
    `last_modified_time` Int64,
    `project_beneficiary_type` LowCardinality(String),
    `sub_project_type` LowCardinality(String),
    `overall_target` Int32,
    `target_per_day` Int32,
    `campaign_duration_in_days` Int32,
    `start_date` Int64,
    `end_date` Int64,
    `product_variant` LowCardinality(String),
    `product_name` LowCardinality(String),
    `target_type` LowCardinality(String),
    `boundary_code` LowCardinality(String),
    `level_one_code` LowCardinality(String),
    `level_two_code` LowCardinality(String),
    `level_three_code` LowCardinality(String),
    `level_four_code` LowCardinality(String),
    `level_five_code` LowCardinality(String),
    `level_six_code` LowCardinality(String),
    `level_seven_code` LowCardinality(String),
    `level_eight_code` LowCardinality(String),
    `level_nine_code` LowCardinality(String),
    `hierarchy_type` LowCardinality(String),
    `task_dates` String,
    `additional_details` String,
    `project_id` String,
    `project_type` LowCardinality(String),
    `project_type_id` String,
    `project_name` String,
    `campaign_number` LowCardinality(String),
    `campaign_id` LowCardinality(String),
    INDEX idx_project_geo (level_two_code, level_three_code, level_four_code, level_five_code, level_six_code) TYPE set(0) GRANULARITY 1
)
ENGINE = ReplacingMergeTree(last_modified_time)
ORDER BY (tenant_id, id, target_type)
SETTINGS index_granularity = 8192
;

CREATE TABLE analytics.project_staff_entity
(
    `id` String,
    `tenant_id` LowCardinality(String),
    `user_id` LowCardinality(String),
    `user_name` LowCardinality(String),
    `name_of_user` LowCardinality(String),
    `user_address` String,
    `role` LowCardinality(String),
    `joined_role` LowCardinality(String) DEFAULT role,
    `boundary_code` LowCardinality(String),
    `is_deleted` Bool,
    `created_by` String,
    `created_time` Int64,
    `task_dates` String,
    `additional_details` String,
    `level_one_code` LowCardinality(String),
    `level_two_code` LowCardinality(String),
    `level_three_code` LowCardinality(String),
    `level_four_code` LowCardinality(String),
    `level_five_code` LowCardinality(String),
    `level_six_code` LowCardinality(String),
    `level_seven_code` LowCardinality(String),
    `level_eight_code` LowCardinality(String),
    `level_nine_code` LowCardinality(String),
    `hierarchy_type` LowCardinality(String),
    `project_id` String,
    `project_type` LowCardinality(String),
    `project_type_id` String,
    `project_name` String,
    `campaign_number` LowCardinality(String),
    `campaign_id` LowCardinality(String),
    INDEX idx_pst_geo (level_two_code, level_three_code, level_four_code, level_five_code, level_six_code) TYPE set(0) GRANULARITY 1
)
ENGINE = ReplacingMergeTree(created_time)
ORDER BY (tenant_id, id)
SETTINGS index_granularity = 8192
;

CREATE TABLE analytics.project_task_campaign_field
(
    `id` String,
    `key` LowCardinality(String),
    `value_type` LowCardinality(String),
    `value_string` String DEFAULT 'NOT_APPLICABLE',
    `value_number` Float64 DEFAULT 0,
    `value_date` Date32 DEFAULT '1970-01-01',
    `value_bool` Bool DEFAULT false,
    `value_array` Array(String) DEFAULT [],
    `tenant_id` LowCardinality(String),
    `campaign_number` LowCardinality(String),
    `last_modified_time` Int64
)
ENGINE = ReplacingMergeTree(last_modified_time)
ORDER BY (id, key)
SETTINGS index_granularity = 8192
;

CREATE TABLE analytics.project_task_entity
(
    `id` String,
    `task_id` String,
    `task_type` LowCardinality(String),
    `status` LowCardinality(String),
    `tenant_id` LowCardinality(String),
    `administration_status` LowCardinality(String),
    `client_reference_id` String,
    `task_client_reference_id` String,
    `project_beneficiary_client_reference_id` String,
    `created_by` String,
    `last_modified_by` String,
    `created_time` Int64,
    `last_modified_time` Int64,
    `product_variant` String,
    `product_name` String,
    `quantity` Int64,
    `delivered_to` String,
    `is_delivered` Bool,
    `delivery_comments` String,
    `household_id` String,
    `member_count` Int32,
    `individual_id` String,
    `user_name` LowCardinality(String),
    `name_of_user` LowCardinality(String),
    `role` LowCardinality(String),
    `joined_role` LowCardinality(String) DEFAULT role,
    `user_address` String,
    `latitude` Float64,
    `longitude` Float64,
    `location_accuracy` Float64,
    `boundary_code` LowCardinality(String),
    `geo_point` String,
    `level_one_code` LowCardinality(String),
    `level_two_code` LowCardinality(String),
    `level_three_code` LowCardinality(String),
    `level_four_code` LowCardinality(String),
    `level_five_code` LowCardinality(String),
    `level_six_code` LowCardinality(String),
    `level_seven_code` LowCardinality(String),
    `level_eight_code` LowCardinality(String),
    `level_nine_code` LowCardinality(String),
    `hierarchy_type` LowCardinality(String),
    `synced_time_stamp` DateTime64(3, 'UTC'),
    `synced_date` Date32,
    `synced_time` Int64,
    `task_dates` Date32,
    `additional_details` String,
    `project_id` String,
    `project_type` LowCardinality(String),
    `project_type_id` String,
    `project_name` String,
    `campaign_number` LowCardinality(String),
    `campaign_id` LowCardinality(String),
    INDEX idx_pt_entity_geo (campaign_number, level_two_code, level_three_code, level_four_code, level_five_code, level_six_code, administration_status) TYPE set(0) GRANULARITY 1,
    INDEX idx_pt_entity_task_dates (campaign_number, task_dates) TYPE minmax GRANULARITY 1,
    INDEX idx_pt_entity_synced_time synced_time_stamp TYPE minmax GRANULARITY 1
)
ENGINE = ReplacingMergeTree(last_modified_time)
ORDER BY (tenant_id, id)
SETTINGS index_granularity = 8192
;

CREATE TABLE analytics.stg_individual
(
    `_ingested_at` DateTime64(3) DEFAULT now64(3),
    `event_id` String,
    `id` String,
    `user_id` String,
    `user_uuid` String,
    `client_reference_id` String,
    `individual_id` String,
    `tenant_id` LowCardinality(String),
    `given_name` String,
    `family_name` String,
    `other_names` String,
    `date_of_birth` Date32,
    `gender` LowCardinality(String),
    `blood_group` LowCardinality(String),
    `mobile_number` String,
    `alt_contact_number` String,
    `email` String,
    `father_name` String,
    `husband_name` String,
    `relationship` LowCardinality(String),
    `photo` String,
    `type` LowCardinality(String),
    `user_name` String,
    `roles` String,
    `is_system_user` Bool,
    `is_system_user_active` Bool,
    `additional_details` String,
    `created_by` String,
    `last_modified_by` String,
    `created_time` Int64,
    `last_modified_time` Int64,
    `client_created_time` Int64,
    `client_last_modified_time` Int64,
    `client_created_by` String,
    `client_last_modified_by` String,
    `row_version` Int64,
    `is_deleted` Bool,
    PROJECTION prj_by_client_ref
    (
        SELECT
            tenant_id,
            client_reference_id,
            id,
            date_of_birth,
            gender,
            additional_details,
            is_deleted,
            last_modified_time
        ORDER BY
            tenant_id,
            client_reference_id,
            id
    )
)
ENGINE = ReplacingMergeTree(last_modified_time)
ORDER BY (tenant_id, id)
SETTINGS index_granularity = 8192, deduplicate_merge_projection_mode = 'rebuild'
;

CREATE TABLE analytics.stg_project
(
    `_ingested_at` DateTime64(3) DEFAULT now64(3),
    `event_id` String,
    `id` String,
    `tenant_id` LowCardinality(String),
    `project_number` String,
    `name` String,
    `project_type_id` String,
    `project_type` LowCardinality(String),
    `project_sub_type` LowCardinality(String),
    `department` LowCardinality(String),
    `description` String,
    `reference_id` String,
    `nature_of_work` LowCardinality(String),
    `address_id` String,
    `start_date` Int64,
    `end_date` Int64,
    `is_task_enabled` Bool,
    `parent` String,
    `project_hierarchy` String,
    `additional_details` String,
    `created_by` String,
    `created_time` Int64,
    `last_modified_by` String,
    `last_modified_time` Int64,
    `row_version` Int64,
    `is_deleted` Bool,
    PROJECTION prj_ingested_at
    (
        SELECT
            _ingested_at,
            tenant_id,
            id
        ORDER BY
            _ingested_at,
            tenant_id,
            id
    ),
    PROJECTION prj_by_name
    (
        SELECT
            tenant_id,
            name,
            id,
            project_type,
            project_type_id,
            reference_id,
            additional_details,
            is_deleted,
            last_modified_time
        ORDER BY
            tenant_id,
            name,
            id
    )
)
ENGINE = ReplacingMergeTree(last_modified_time)
ORDER BY (tenant_id, id)
SETTINGS index_granularity = 8192, deduplicate_merge_projection_mode = 'rebuild'
;

CREATE TABLE analytics.stock_campaign_field
(
    `id` String,
    `key` LowCardinality(String),
    `value_type` LowCardinality(String),
    `value_string` String DEFAULT 'NOT_APPLICABLE',
    `value_number` Float64 DEFAULT 0,
    `value_date` Date32 DEFAULT '1970-01-01',
    `value_bool` Bool DEFAULT false,
    `value_array` Array(String) DEFAULT [],
    `tenant_id` LowCardinality(String),
    `campaign_number` LowCardinality(String),
    `last_modified_time` Int64
)
ENGINE = ReplacingMergeTree(last_modified_time)
ORDER BY (tenant_id, id, key)
SETTINGS index_granularity = 8192
;

CREATE TABLE analytics.stock_entity
(
    `id` String,
    `facility_id` LowCardinality(String),
    `transacting_facility_id` LowCardinality(String),
    `facility_name` LowCardinality(String),
    `transacting_facility_name` LowCardinality(String),
    `product_variant` LowCardinality(String),
    `product_name` LowCardinality(String),
    `physical_count` Int32,
    `event_type` LowCardinality(String),
    `reason` LowCardinality(String),
    `user_name` LowCardinality(String),
    `name_of_user` LowCardinality(String),
    `role` LowCardinality(String),
    `joined_role` LowCardinality(String) DEFAULT role,
    `user_address` String,
    `date_of_entry` Int64,
    `level_one_code` LowCardinality(String),
    `level_two_code` LowCardinality(String),
    `level_three_code` LowCardinality(String),
    `level_four_code` LowCardinality(String),
    `level_five_code` LowCardinality(String),
    `level_six_code` LowCardinality(String),
    `level_seven_code` LowCardinality(String),
    `level_eight_code` LowCardinality(String),
    `level_nine_code` LowCardinality(String),
    `hierarchy_type` LowCardinality(String),
    `created_by` String,
    `last_modified_by` String,
    `created_time` Int64,
    `last_modified_time` Int64,
    `synced_time_stamp` DateTime64(3, 'UTC'),
    `synced_time` Int64,
    `additional_fields` String,
    `client_reference_id` String,
    `tenant_id` LowCardinality(String),
    `facility_type` LowCardinality(String),
    `transacting_facility_type` LowCardinality(String),
    `facility_level` LowCardinality(String),
    `transacting_facility_level` LowCardinality(String),
    `task_dates` Date32,
    `synced_date` Date32,
    `waybill_number` String,
    `project_id` String,
    `project_type` LowCardinality(String),
    `project_type_id` String,
    `project_name` String,
    `campaign_number` LowCardinality(String),
    `campaign_id` LowCardinality(String),
    INDEX idx_stock_geo (facility_id, level_two_code, level_three_code, level_four_code, level_five_code, level_six_code) TYPE set(0) GRANULARITY 1,
    INDEX idx_stock_cat (facility_type, product_variant, product_name) TYPE set(0) GRANULARITY 1,
    INDEX idx_stock_date_entry date_of_entry TYPE minmax GRANULARITY 1,
    INDEX idx_stock_task_dates task_dates TYPE minmax GRANULARITY 1,
    INDEX idx_stock_synced_time synced_time_stamp TYPE minmax GRANULARITY 1
)
ENGINE = ReplacingMergeTree(last_modified_time)
ORDER BY (tenant_id, id)
SETTINGS index_granularity = 8192
;

CREATE TABLE analytics.user_action_entity
(
    `id` String,
    `tenant_id` LowCardinality(String),
    `client_reference_id` String,
    `latitude` Float64,
    `longitude` Float64,
    `location_accuracy` Float64,
    `boundary_code` String,
    `action` LowCardinality(String),
    `beneficiary_tag` String,
    `resource_tag` String,
    `is_deleted` Bool,
    `additional_fields` String,
    `created_by` String,
    `last_modified_by` String,
    `created_time` Int64,
    `last_modified_time` Int64,
    `client_created_by` String,
    `client_last_modified_by` String,
    `client_created_time` Int64,
    `client_last_modified_time` Int64,
    `project_id` String,
    `project_type` LowCardinality(String),
    `project_type_id` String,
    `user_name` LowCardinality(String),
    `name_of_user` LowCardinality(String),
    `role` LowCardinality(String),
    `joined_role` LowCardinality(String) DEFAULT role,
    `synced_time_stamp` DateTime64(3, 'UTC'),
    `synced_time` Int64,
    `task_dates` Date32,
    `synced_date` Date32,
    `geo_latitude` Float64,
    `geo_longitude` Float64,
    `level_one_code` LowCardinality(String),
    `level_two_code` LowCardinality(String),
    `level_three_code` LowCardinality(String),
    `level_four_code` LowCardinality(String),
    `level_five_code` LowCardinality(String),
    `level_six_code` LowCardinality(String),
    `level_seven_code` LowCardinality(String),
    `level_eight_code` LowCardinality(String),
    `level_nine_code` LowCardinality(String),
    `hierarchy_type` LowCardinality(String),
    `additional_details` String,
    `project_name` String,
    `campaign_number` LowCardinality(String),
    `campaign_id` LowCardinality(String)
)
ENGINE = ReplacingMergeTree(client_last_modified_time)
ORDER BY (tenant_id, id)
SETTINGS index_granularity = 8192
;

