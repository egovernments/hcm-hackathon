-- Tables used only by the Postgres -> bronze path (pg_to_bronze, no Kafka). Run after the pipeline DDL.

-- Postgres public.boundary_relationship (one tenant), loaded by pg_to_bronze.
CREATE TABLE IF NOT EXISTS analytics.stg_boundary_relationship (
    event_id                    String,
    id                          String,
    tenant_id                   LowCardinality(String),
    hierarchy_type              LowCardinality(String),
    code                        String,
    boundary_type               LowCardinality(String),
    parent                      String,
    ancestral_materialized_path String,
    created_by                  String,
    created_time                Int64,
    last_modified_by            String,
    last_modified_time          Int64,
    _ingested_at                DateTime64(3) DEFAULT now64(3)
)
ENGINE = ReplacingMergeTree(last_modified_time)
ORDER BY (tenant_id, hierarchy_type, code);

-- boundary code -> its nine levels; replaces the boundary-service for the silver DAGs.
CREATE TABLE IF NOT EXISTS analytics.lkp_boundary_levels (
    tenant_id         String,
    hierarchy_type    String,
    boundary_code     String,
    level_one_code    String,
    level_two_code    String,
    level_three_code  String,
    level_four_code   String,
    level_five_code   String,
    level_six_code    String,
    level_seven_code  String,
    level_eight_code  String,
    level_nine_code   String,
    chain_complete    Bool
)
ENGINE = MergeTree
ORDER BY (tenant_id, hierarchy_type, boundary_code);

-- Postgres change counters seen at the last load of each table (pg_stat_user_tables).
CREATE TABLE IF NOT EXISTS analytics.pg_load_state (
    pg_schema  String,
    pg_table   String,
    n_ins      Int64,
    n_upd      Int64,
    n_del      Int64,
    loaded_at  DateTime64(3) DEFAULT now64(3)
)
ENGINE = ReplacingMergeTree(loaded_at)
ORDER BY (pg_schema, pg_table);
