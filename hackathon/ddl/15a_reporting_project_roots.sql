-- =====================================================================
-- Project roots: which campaign tree each project belongs to.
--
-- WHY: a campaign is a root project and everything under it, and the report
-- service filters on the root's project id. The entity tables do not record a
-- project's parent: only analytics.stg_project.project_hierarchy does. This file
-- copies that one fact into the team workspace, so the marts (16-19) read the
-- entity tables and this table, and no staging table.
--
-- BUILD: run BEFORE files 16-19, once per tenant or per campaign tree. Needs a
-- write account. A re-run replaces the rows. An empty root builds every tree of
-- the tenant.
--   clickhouse-client --multiquery \
--     --param_tenant=<tenant> --param_root=<root project id> < 15a_reporting_project_roots.sql
-- A tenant that is not built here gets an empty root_project_id in the marts.
-- =====================================================================

CREATE TABLE IF NOT EXISTS unifyhack_workspace.rpt_project_roots
(
    tenant_id         LowCardinality(String),
    root_project_id   LowCardinality(String) COMMENT 'Root project of the tree: the campaign the report service filters on (its context_id)',
    root_name         LowCardinality(String),
    root_reference_id LowCardinality(String) COMMENT 'Not unique: two root projects can share it',
    project_id        String,
    project_name      String,
    campaign_number   LowCardinality(String) COMMENT 'project_entity.campaign_number of this project',
    project_type      LowCardinality(String),
    boundary_code     LowCardinality(String) COMMENT 'Area of this project',
    area_levels       Array(String)          COMMENT 'Boundary codes from the top of the hierarchy down to this project'
)
ENGINE = MergeTree
PARTITION BY tenant_id
ORDER BY (tenant_id, root_project_id, project_id)
COMMENT 'Reporting: the root project of every project. See hackathon/ddl/15a_reporting_project_roots.sql';

ALTER TABLE unifyhack_workspace.rpt_project_roots
    ADD COLUMN IF NOT EXISTS boundary_code LowCardinality(String) COMMENT 'Area of this project',
    ADD COLUMN IF NOT EXISTS area_levels   Array(String) COMMENT 'Boundary codes from the top of the hierarchy down to this project';

DELETE FROM unifyhack_workspace.rpt_project_roots
WHERE tenant_id = {tenant:String} AND ({root:String} = '' OR root_project_id = {root:String});

INSERT INTO unifyhack_workspace.rpt_project_roots
WITH
tree AS (
    -- The one read of a staging table: nothing else holds a project's parents.
    SELECT id, name, reference_id,
           if(project_hierarchy = '', [toString(id)], splitByChar('.', project_hierarchy)) AS chain,
           if(project_hierarchy = '' OR project_hierarchy = id,
              id, splitByChar('.', project_hierarchy)[1]) AS root
    FROM analytics.stg_project FINAL
    WHERE tenant_id = {tenant:String}
),
projects AS (
    SELECT project_id,
           any(project_name)    AS project_name,
           any(campaign_number) AS campaign_number,
           any(project_type)    AS project_type,
           any(boundary_code)   AS boundary_code
    FROM analytics.project_entity
    WHERE tenant_id = {tenant:String} AND project_id != ''
    GROUP BY project_id
),
paths AS (
    -- A project's area path is the area of each project above it, then its own.
    SELECT c.id AS id,
           arrayMap(x -> x.2, arraySort(x -> x.1, groupArray((c.depth, toString(a.boundary_code))))) AS area_levels
    FROM (SELECT id, ancestor, depth
          FROM tree
          ARRAY JOIN chain AS ancestor, arrayEnumerate(chain) AS depth) AS c
    LEFT JOIN projects AS a ON a.project_id = c.ancestor
    GROUP BY c.id
)
SELECT
    {tenant:String}  AS tenant_id,
    t.root           AS root_project_id,
    r.name           AS root_name,
    r.reference_id   AS root_reference_id,
    p.project_id     AS project_id,
    p.project_name   AS project_name,
    p.campaign_number AS campaign_number,
    p.project_type   AS project_type,
    p.boundary_code  AS boundary_code,
    a.area_levels    AS area_levels
FROM projects AS p
INNER JOIN tree AS t ON t.id = p.project_id
LEFT JOIN tree AS r ON r.id = t.root
LEFT JOIN paths AS a ON a.id = p.project_id
WHERE {root:String} = '' OR t.root = {root:String};

-- ---------------------------------------------------------------------
-- Area lookup and source views.
-- Some campaigns save no level codes on their records. These views fill
-- an empty level from the project tree, so the marts read them instead of the
-- four tables below. A level already on the record is never changed.
-- Keys: b: boundary code, p: project id, c: campaign number.
-- ---------------------------------------------------------------------
DROP TABLE IF EXISTS unifyhack_workspace.rpt_area_lookup;

CREATE TABLE unifyhack_workspace.rpt_area_lookup
(
    tenant_id String,
    area_key  String,
    levels    Array(String)
)
ENGINE = Join(ANY, LEFT, tenant_id, area_key);

INSERT INTO unifyhack_workspace.rpt_area_lookup
SELECT toString(tenant_id), concat('p:', project_id), area_levels
FROM unifyhack_workspace.rpt_project_roots
UNION ALL
SELECT toString(tenant_id), concat('b:', boundary_code), any(area_levels)
FROM unifyhack_workspace.rpt_project_roots
WHERE boundary_code != ''
GROUP BY tenant_id, boundary_code
UNION ALL
SELECT toString(tenant_id), concat('c:', campaign_number), any(area_levels)
FROM unifyhack_workspace.rpt_project_roots
WHERE campaign_number != ''
GROUP BY tenant_id, campaign_number
HAVING uniqExact(area_levels) = 1;

CREATE OR REPLACE VIEW unifyhack_workspace.rpt_src_task AS
SELECT * REPLACE (
    if(level_one_code != '', toString(level_one_code), (if(empty(joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('b:', boundary_code))), joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('p:', project_id)), joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('b:', boundary_code))))[1]) AS level_one_code,
    if(level_two_code != '', toString(level_two_code), (if(empty(joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('b:', boundary_code))), joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('p:', project_id)), joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('b:', boundary_code))))[2]) AS level_two_code,
    if(level_three_code != '', toString(level_three_code), (if(empty(joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('b:', boundary_code))), joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('p:', project_id)), joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('b:', boundary_code))))[3]) AS level_three_code,
    if(level_four_code != '', toString(level_four_code), (if(empty(joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('b:', boundary_code))), joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('p:', project_id)), joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('b:', boundary_code))))[4]) AS level_four_code,
    if(level_five_code != '', toString(level_five_code), (if(empty(joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('b:', boundary_code))), joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('p:', project_id)), joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('b:', boundary_code))))[5]) AS level_five_code,
    if(level_six_code != '', toString(level_six_code), (if(empty(joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('b:', boundary_code))), joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('p:', project_id)), joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('b:', boundary_code))))[6]) AS level_six_code,
    if(level_seven_code != '', toString(level_seven_code), (if(empty(joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('b:', boundary_code))), joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('p:', project_id)), joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('b:', boundary_code))))[7]) AS level_seven_code,
    if(level_eight_code != '', toString(level_eight_code), (if(empty(joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('b:', boundary_code))), joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('p:', project_id)), joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('b:', boundary_code))))[8]) AS level_eight_code,
    if(level_nine_code != '', toString(level_nine_code), (if(empty(joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('b:', boundary_code))), joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('p:', project_id)), joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('b:', boundary_code))))[9]) AS level_nine_code
)
FROM analytics.project_task_entity FINAL;

CREATE OR REPLACE VIEW unifyhack_workspace.rpt_src_staff AS
SELECT * REPLACE (
    if(level_one_code != '', toString(level_one_code), (if(empty(joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('b:', boundary_code))), joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('p:', project_id)), joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('b:', boundary_code))))[1]) AS level_one_code,
    if(level_two_code != '', toString(level_two_code), (if(empty(joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('b:', boundary_code))), joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('p:', project_id)), joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('b:', boundary_code))))[2]) AS level_two_code,
    if(level_three_code != '', toString(level_three_code), (if(empty(joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('b:', boundary_code))), joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('p:', project_id)), joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('b:', boundary_code))))[3]) AS level_three_code,
    if(level_four_code != '', toString(level_four_code), (if(empty(joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('b:', boundary_code))), joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('p:', project_id)), joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('b:', boundary_code))))[4]) AS level_four_code,
    if(level_five_code != '', toString(level_five_code), (if(empty(joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('b:', boundary_code))), joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('p:', project_id)), joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('b:', boundary_code))))[5]) AS level_five_code,
    if(level_six_code != '', toString(level_six_code), (if(empty(joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('b:', boundary_code))), joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('p:', project_id)), joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('b:', boundary_code))))[6]) AS level_six_code,
    if(level_seven_code != '', toString(level_seven_code), (if(empty(joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('b:', boundary_code))), joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('p:', project_id)), joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('b:', boundary_code))))[7]) AS level_seven_code,
    if(level_eight_code != '', toString(level_eight_code), (if(empty(joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('b:', boundary_code))), joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('p:', project_id)), joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('b:', boundary_code))))[8]) AS level_eight_code,
    if(level_nine_code != '', toString(level_nine_code), (if(empty(joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('b:', boundary_code))), joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('p:', project_id)), joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('b:', boundary_code))))[9]) AS level_nine_code
)
FROM analytics.project_staff_entity FINAL;

CREATE OR REPLACE VIEW unifyhack_workspace.rpt_src_stock AS
SELECT * REPLACE (
    if(level_one_code != '', toString(level_one_code), (joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('p:', project_id)))[1]) AS level_one_code,
    if(level_two_code != '', toString(level_two_code), (joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('p:', project_id)))[2]) AS level_two_code,
    if(level_three_code != '', toString(level_three_code), (joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('p:', project_id)))[3]) AS level_three_code,
    if(level_four_code != '', toString(level_four_code), (joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('p:', project_id)))[4]) AS level_four_code,
    if(level_five_code != '', toString(level_five_code), (joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('p:', project_id)))[5]) AS level_five_code,
    if(level_six_code != '', toString(level_six_code), (joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('p:', project_id)))[6]) AS level_six_code,
    if(level_seven_code != '', toString(level_seven_code), (joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('p:', project_id)))[7]) AS level_seven_code,
    if(level_eight_code != '', toString(level_eight_code), (joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('p:', project_id)))[8]) AS level_eight_code,
    if(level_nine_code != '', toString(level_nine_code), (joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), concat('p:', project_id)))[9]) AS level_nine_code
)
FROM analytics.stock_entity FINAL;

CREATE OR REPLACE VIEW unifyhack_workspace.rpt_src_household AS
SELECT * REPLACE (
    if(level_one_code != '', toString(level_one_code), (joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), if(project_id != '', concat('p:', project_id), concat('c:', campaign_number))))[1]) AS level_one_code,
    if(level_two_code != '', toString(level_two_code), (joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), if(project_id != '', concat('p:', project_id), concat('c:', campaign_number))))[2]) AS level_two_code,
    if(level_three_code != '', toString(level_three_code), (joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), if(project_id != '', concat('p:', project_id), concat('c:', campaign_number))))[3]) AS level_three_code,
    if(level_four_code != '', toString(level_four_code), (joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), if(project_id != '', concat('p:', project_id), concat('c:', campaign_number))))[4]) AS level_four_code,
    if(level_five_code != '', toString(level_five_code), (joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), if(project_id != '', concat('p:', project_id), concat('c:', campaign_number))))[5]) AS level_five_code,
    if(level_six_code != '', toString(level_six_code), (joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), if(project_id != '', concat('p:', project_id), concat('c:', campaign_number))))[6]) AS level_six_code,
    if(level_seven_code != '', toString(level_seven_code), (joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), if(project_id != '', concat('p:', project_id), concat('c:', campaign_number))))[7]) AS level_seven_code,
    if(level_eight_code != '', toString(level_eight_code), (joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), if(project_id != '', concat('p:', project_id), concat('c:', campaign_number))))[8]) AS level_eight_code,
    if(level_nine_code != '', toString(level_nine_code), (joinGet('unifyhack_workspace.rpt_area_lookup', 'levels', toString(tenant_id), if(project_id != '', concat('p:', project_id), concat('c:', campaign_number))))[9]) AS level_nine_code
)
FROM analytics.household_entity FINAL;
