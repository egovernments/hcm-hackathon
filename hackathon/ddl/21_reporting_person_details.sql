-- PERSONAL DATA. Details of the people in one campaign's reporting marts,
-- copied from analytics for the report lookups. Children and their household
-- heads: name only. Bednet household heads: also gender, date of birth and
-- mobile number, which the bednet household reports show.
--
-- Run once per campaign, after 16, 18 and 20, with --param_tenant and
-- --param_campaign. Needs a write account on unifyhack_workspace. Everyone who
-- can read that database can read this table: drop it when it is not needed.
-- Rows of all versions are kept; take the latest with argMax(..., row_version).
-- A deleted version is copied with its details blank, so it hides older ones.

CREATE TABLE IF NOT EXISTS unifyhack_workspace.rpt_individual
(
    tenant_id            LowCardinality(String),
    client_reference_id  String,
    given_name           String,
    date_of_birth        Date32,
    gender               LowCardinality(String),
    mobile_number        String,
    row_version          Int64
)
ENGINE = ReplacingMergeTree(row_version)
ORDER BY (tenant_id, client_reference_id)
COMMENT 'Reporting, PERSONAL DATA: see hackathon/ddl/21_reporting_person_details.sql';

INSERT INTO unifyhack_workspace.rpt_individual (tenant_id, client_reference_id, given_name, row_version)
SELECT tenant_id, client_reference_id, if(is_deleted, '', given_name), row_version
FROM analytics.stg_individual
WHERE tenant_id = {tenant:String}
  AND client_reference_id IN
      (SELECT arrayJoin([individual_client_reference_id, head_individual_client_reference_id])
       FROM unifyhack_workspace.rpt_combined_child_report
       WHERE tenant_id = {tenant:String} AND campaign_number IN
             (SELECT reference_id FROM unifyhack_workspace.rpt_project
              WHERE tenant_id = {tenant:String} AND reference_id != '' AND splitByChar('.', if(project_hierarchy = '', id, project_hierarchy))[1] IN
                    (SELECT id FROM unifyhack_workspace.rpt_project
                     WHERE tenant_id = {tenant:String} AND (reference_id = {campaign:String} OR id = {campaign:String})
                       AND (project_hierarchy = '' OR project_hierarchy = id))))
  AND client_reference_id != '';

INSERT INTO unifyhack_workspace.rpt_individual
SELECT tenant_id, client_reference_id, if(is_deleted, '', given_name), if(is_deleted, toDate32(0), date_of_birth),
       if(is_deleted, '', gender), if(is_deleted, '', mobile_number), row_version
FROM analytics.stg_individual
WHERE tenant_id = {tenant:String}
  AND client_reference_id IN
      (SELECT head_individual_ref FROM unifyhack_workspace.rpt_household_registration
       WHERE tenant_id = {tenant:String} AND campaign_number IN
             (SELECT reference_id FROM unifyhack_workspace.rpt_project
              WHERE tenant_id = {tenant:String} AND reference_id != '' AND splitByChar('.', if(project_hierarchy = '', id, project_hierarchy))[1] IN
                    (SELECT id FROM unifyhack_workspace.rpt_project
                     WHERE tenant_id = {tenant:String} AND (reference_id = {campaign:String} OR id = {campaign:String})
                       AND (project_hierarchy = '' OR project_hierarchy = id))))
  AND client_reference_id != '';
