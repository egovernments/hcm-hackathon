-- Projects, areas and targets of one campaign, copied from analytics.
-- Only the columns the report service reads. Person details are in 21.
--
-- Run once per campaign with --param_tenant and --param_campaign (the campaign
-- number or the id of the top project; use the id if two campaigns share it). Needs a write account on unifyhack_workspace.
-- Running it again replaces rows with the same key. Rows that were removed from
-- the source stay until they are deleted by hand.
-- Read these tables with FINAL.

CREATE TABLE IF NOT EXISTS unifyhack_workspace.rpt_project
(
    tenant_id          LowCardinality(String),
    id                 String,
    reference_id       String   COMMENT 'campaign number',
    name               String,
    project_type       LowCardinality(String),
    start_date         Int64,
    end_date           Int64,
    project_hierarchy  String   COMMENT 'ids from the top project down, joined by dots',
    is_deleted         Bool,
    _ingested_at       DateTime64(3)
)
ENGINE = ReplacingMergeTree(_ingested_at)
ORDER BY (tenant_id, id)
COMMENT 'Reporting: projects of the loaded campaigns. See hackathon/ddl/20_reporting_project_tables.sql';

CREATE TABLE IF NOT EXISTS unifyhack_workspace.rpt_project_address
(
    tenant_id      LowCardinality(String),
    id             String,
    project_id     String,
    boundary       LowCardinality(String),
    boundary_type  LowCardinality(String),
    _ingested_at   DateTime64(3)
)
ENGINE = ReplacingMergeTree(_ingested_at)
ORDER BY (tenant_id, id)
COMMENT 'Reporting: area of each project. See hackathon/ddl/20_reporting_project_tables.sql';

CREATE TABLE IF NOT EXISTS unifyhack_workspace.rpt_project_target
(
    tenant_id         LowCardinality(String),
    id                String,
    project_id        String,
    beneficiary_type  LowCardinality(String),
    target_no         Int64,
    is_deleted        Bool,
    _ingested_at      DateTime64(3)
)
ENGINE = ReplacingMergeTree(_ingested_at)
ORDER BY (tenant_id, project_id, id)
COMMENT 'Reporting: targets of each project. See hackathon/ddl/20_reporting_project_tables.sql';

INSERT INTO unifyhack_workspace.rpt_project
SELECT tenant_id, id, reference_id, name, project_type, start_date, end_date, project_hierarchy, is_deleted, _ingested_at
FROM analytics.stg_project FINAL
WHERE tenant_id = {tenant:String}
  AND splitByChar('.', if(project_hierarchy = '', id, project_hierarchy))[1] IN
      (SELECT id FROM analytics.stg_project FINAL
       WHERE tenant_id = {tenant:String} AND (reference_id = {campaign:String} OR id = {campaign:String}) AND NOT is_deleted
         AND (project_hierarchy = '' OR project_hierarchy = id));

INSERT INTO unifyhack_workspace.rpt_project_address
SELECT tenant_id, id, project_id, boundary, boundary_type, _ingested_at
FROM analytics.stg_project_address FINAL
WHERE tenant_id = {tenant:String}
  AND project_id IN
      (SELECT id FROM analytics.stg_project FINAL
       WHERE tenant_id = {tenant:String}
         AND splitByChar('.', if(project_hierarchy = '', id, project_hierarchy))[1] IN
             (SELECT id FROM analytics.stg_project FINAL
              WHERE tenant_id = {tenant:String} AND (reference_id = {campaign:String} OR id = {campaign:String}) AND NOT is_deleted
                AND (project_hierarchy = '' OR project_hierarchy = id)));

INSERT INTO unifyhack_workspace.rpt_project_target
SELECT {tenant:String} AS tenant_id, id, project_id, beneficiary_type, target_no, is_deleted, _ingested_at
FROM analytics.stg_project_target FINAL
WHERE project_id IN
      (SELECT id FROM analytics.stg_project FINAL
       WHERE tenant_id = {tenant:String}
         AND splitByChar('.', if(project_hierarchy = '', id, project_hierarchy))[1] IN
             (SELECT id FROM analytics.stg_project FINAL
              WHERE tenant_id = {tenant:String} AND (reference_id = {campaign:String} OR id = {campaign:String}) AND NOT is_deleted
                AND (project_hierarchy = '' OR project_hierarchy = id)));

-- Area names of the campaign's tenant, in every language.
CREATE TABLE IF NOT EXISTS unifyhack_workspace.rpt_boundary_label
(
    tenant_id           LowCardinality(String),
    hierarchy_type      LowCardinality(String),
    module              LowCardinality(String),
    locale              LowCardinality(String),
    code                String,
    value               String,
    last_modified_date  DateTime64(3, 'UTC')
)
ENGINE = ReplacingMergeTree(last_modified_date)
ORDER BY (tenant_id, locale, code, hierarchy_type, module)
COMMENT 'Reporting: area names. See hackathon/ddl/20_reporting_project_tables.sql';

INSERT INTO unifyhack_workspace.rpt_boundary_label
SELECT tenant_id, hierarchy_type, module, locale, code, value, last_modified_date
FROM analytics.boundary_hierarchy_localization_dim FINAL
WHERE tenant_id = {tenant:String};
