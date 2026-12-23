-- =====================================================================
-- Campaign label: give one campaign tree a chosen campaign_number in the marts.
--
-- WHY: the report service filters the marts on campaign_number = the root
-- project's reference_id, but sub-projects carry their own numbers. This writes
-- that reference_id on the rows of one tree.
-- NOT NEEDED with a report service that selects rows by root_project_id (the
-- templates' rootColumn). Kept only for an older service.
-- WARNING: root projects can share a reference_id. After labelling one tree with
-- it, a report for another tree that shares it shows the labelled tree's rows.
-- The fix is for the service to filter on root_project_id; then drop this step.
--
-- BUILD: run AFTER files 16-19, and again after any rebuild of them. To undo,
-- rebuild the tree. campaign_number is in the sort keys, so the rows are copied
-- out, deleted and put back.
--   clickhouse-client --multiquery --param_tenant=<tenant> \
--     --param_root=<root project id> --param_label=<reference_id> --param_from='' \
--     < 19a_reporting_campaign_label.sql
-- --param_from='' relabels every row of the tree; a value relabels only the rows
-- that carry it. The total tables label each tree with its root's own number, so
-- another tree with the same reference_id must be moved away too:
--   --param_root=<other root> --param_label=<unused value> --param_from=<reference_id>
-- =====================================================================

-- rpt_combined_child_report
DROP TABLE IF EXISTS unifyhack_workspace.tmp_label_rpt_combined_child_report;
CREATE TABLE unifyhack_workspace.tmp_label_rpt_combined_child_report AS unifyhack_workspace.rpt_combined_child_report;
INSERT INTO unifyhack_workspace.tmp_label_rpt_combined_child_report
SELECT * REPLACE ({label:String} AS campaign_number) FROM unifyhack_workspace.rpt_combined_child_report
WHERE tenant_id = {tenant:String} AND root_project_id = {root:String} AND campaign_number != {label:String}
  AND ({from:String} = '' OR campaign_number = {from:String});
DELETE FROM unifyhack_workspace.rpt_combined_child_report
WHERE tenant_id = {tenant:String} AND root_project_id = {root:String} AND campaign_number != {label:String}
  AND ({from:String} = '' OR campaign_number = {from:String});
INSERT INTO unifyhack_workspace.rpt_combined_child_report SELECT * FROM unifyhack_workspace.tmp_label_rpt_combined_child_report;
DROP TABLE unifyhack_workspace.tmp_label_rpt_combined_child_report;

-- rpt_stock_movements
DROP TABLE IF EXISTS unifyhack_workspace.tmp_label_rpt_stock_movements;
CREATE TABLE unifyhack_workspace.tmp_label_rpt_stock_movements AS unifyhack_workspace.rpt_stock_movements;
INSERT INTO unifyhack_workspace.tmp_label_rpt_stock_movements
SELECT * REPLACE ({label:String} AS campaign_number) FROM unifyhack_workspace.rpt_stock_movements
WHERE tenant_id = {tenant:String} AND root_project_id = {root:String} AND campaign_number != {label:String}
  AND ({from:String} = '' OR campaign_number = {from:String});
DELETE FROM unifyhack_workspace.rpt_stock_movements
WHERE tenant_id = {tenant:String} AND root_project_id = {root:String} AND campaign_number != {label:String}
  AND ({from:String} = '' OR campaign_number = {from:String});
INSERT INTO unifyhack_workspace.rpt_stock_movements SELECT * FROM unifyhack_workspace.tmp_label_rpt_stock_movements;
DROP TABLE unifyhack_workspace.tmp_label_rpt_stock_movements;

-- rpt_stock_holder_totals
DROP TABLE IF EXISTS unifyhack_workspace.tmp_label_rpt_stock_holder_totals;
CREATE TABLE unifyhack_workspace.tmp_label_rpt_stock_holder_totals AS unifyhack_workspace.rpt_stock_holder_totals;
INSERT INTO unifyhack_workspace.tmp_label_rpt_stock_holder_totals
SELECT * REPLACE ({label:String} AS campaign_number) FROM unifyhack_workspace.rpt_stock_holder_totals
WHERE tenant_id = {tenant:String} AND root_project_id = {root:String} AND campaign_number != {label:String}
  AND ({from:String} = '' OR campaign_number = {from:String});
DELETE FROM unifyhack_workspace.rpt_stock_holder_totals
WHERE tenant_id = {tenant:String} AND root_project_id = {root:String} AND campaign_number != {label:String}
  AND ({from:String} = '' OR campaign_number = {from:String});
INSERT INTO unifyhack_workspace.rpt_stock_holder_totals SELECT * FROM unifyhack_workspace.tmp_label_rpt_stock_holder_totals;
DROP TABLE unifyhack_workspace.tmp_label_rpt_stock_holder_totals;

-- rpt_user_administered
DROP TABLE IF EXISTS unifyhack_workspace.tmp_label_rpt_user_administered;
CREATE TABLE unifyhack_workspace.tmp_label_rpt_user_administered AS unifyhack_workspace.rpt_user_administered;
INSERT INTO unifyhack_workspace.tmp_label_rpt_user_administered
SELECT * REPLACE ({label:String} AS campaign_number) FROM unifyhack_workspace.rpt_user_administered
WHERE tenant_id = {tenant:String} AND root_project_id = {root:String} AND campaign_number != {label:String}
  AND ({from:String} = '' OR campaign_number = {from:String});
DELETE FROM unifyhack_workspace.rpt_user_administered
WHERE tenant_id = {tenant:String} AND root_project_id = {root:String} AND campaign_number != {label:String}
  AND ({from:String} = '' OR campaign_number = {from:String});
INSERT INTO unifyhack_workspace.rpt_user_administered SELECT * FROM unifyhack_workspace.tmp_label_rpt_user_administered;
DROP TABLE unifyhack_workspace.tmp_label_rpt_user_administered;

-- rpt_household_registration
DROP TABLE IF EXISTS unifyhack_workspace.tmp_label_rpt_household_registration;
CREATE TABLE unifyhack_workspace.tmp_label_rpt_household_registration AS unifyhack_workspace.rpt_household_registration;
INSERT INTO unifyhack_workspace.tmp_label_rpt_household_registration
SELECT * REPLACE ({label:String} AS campaign_number) FROM unifyhack_workspace.rpt_household_registration
WHERE tenant_id = {tenant:String} AND root_project_id = {root:String} AND campaign_number != {label:String}
  AND ({from:String} = '' OR campaign_number = {from:String});
DELETE FROM unifyhack_workspace.rpt_household_registration
WHERE tenant_id = {tenant:String} AND root_project_id = {root:String} AND campaign_number != {label:String}
  AND ({from:String} = '' OR campaign_number = {from:String});
INSERT INTO unifyhack_workspace.rpt_household_registration SELECT * FROM unifyhack_workspace.tmp_label_rpt_household_registration;
DROP TABLE unifyhack_workspace.tmp_label_rpt_household_registration;

-- rpt_household_distribution
DROP TABLE IF EXISTS unifyhack_workspace.tmp_label_rpt_household_distribution;
CREATE TABLE unifyhack_workspace.tmp_label_rpt_household_distribution AS unifyhack_workspace.rpt_household_distribution;
INSERT INTO unifyhack_workspace.tmp_label_rpt_household_distribution
SELECT * REPLACE ({label:String} AS campaign_number) FROM unifyhack_workspace.rpt_household_distribution
WHERE tenant_id = {tenant:String} AND root_project_id = {root:String} AND campaign_number != {label:String}
  AND ({from:String} = '' OR campaign_number = {from:String});
DELETE FROM unifyhack_workspace.rpt_household_distribution
WHERE tenant_id = {tenant:String} AND root_project_id = {root:String} AND campaign_number != {label:String}
  AND ({from:String} = '' OR campaign_number = {from:String});
INSERT INTO unifyhack_workspace.rpt_household_distribution SELECT * FROM unifyhack_workspace.tmp_label_rpt_household_distribution;
DROP TABLE unifyhack_workspace.tmp_label_rpt_household_distribution;

-- rpt_users
DROP TABLE IF EXISTS unifyhack_workspace.tmp_label_rpt_users;
CREATE TABLE unifyhack_workspace.tmp_label_rpt_users AS unifyhack_workspace.rpt_users;
INSERT INTO unifyhack_workspace.tmp_label_rpt_users
SELECT * REPLACE ({label:String} AS campaign_number) FROM unifyhack_workspace.rpt_users
WHERE tenant_id = {tenant:String} AND root_project_id = {root:String} AND campaign_number != {label:String}
  AND ({from:String} = '' OR campaign_number = {from:String});
DELETE FROM unifyhack_workspace.rpt_users
WHERE tenant_id = {tenant:String} AND root_project_id = {root:String} AND campaign_number != {label:String}
  AND ({from:String} = '' OR campaign_number = {from:String});
INSERT INTO unifyhack_workspace.rpt_users SELECT * FROM unifyhack_workspace.tmp_label_rpt_users;
DROP TABLE unifyhack_workspace.tmp_label_rpt_users;

-- rpt_user_daily_activity
DROP TABLE IF EXISTS unifyhack_workspace.tmp_label_rpt_user_daily_activity;
CREATE TABLE unifyhack_workspace.tmp_label_rpt_user_daily_activity AS unifyhack_workspace.rpt_user_daily_activity;
INSERT INTO unifyhack_workspace.tmp_label_rpt_user_daily_activity
SELECT * REPLACE ({label:String} AS campaign_number) FROM unifyhack_workspace.rpt_user_daily_activity
WHERE tenant_id = {tenant:String} AND root_project_id = {root:String} AND campaign_number != {label:String}
  AND ({from:String} = '' OR campaign_number = {from:String});
DELETE FROM unifyhack_workspace.rpt_user_daily_activity
WHERE tenant_id = {tenant:String} AND root_project_id = {root:String} AND campaign_number != {label:String}
  AND ({from:String} = '' OR campaign_number = {from:String});
INSERT INTO unifyhack_workspace.rpt_user_daily_activity SELECT * FROM unifyhack_workspace.tmp_label_rpt_user_daily_activity;
DROP TABLE unifyhack_workspace.tmp_label_rpt_user_daily_activity;

-- rpt_user_sync_status
DROP TABLE IF EXISTS unifyhack_workspace.tmp_label_rpt_user_sync_status;
CREATE TABLE unifyhack_workspace.tmp_label_rpt_user_sync_status AS unifyhack_workspace.rpt_user_sync_status;
INSERT INTO unifyhack_workspace.tmp_label_rpt_user_sync_status
SELECT * REPLACE ({label:String} AS campaign_number) FROM unifyhack_workspace.rpt_user_sync_status
WHERE tenant_id = {tenant:String} AND root_project_id = {root:String} AND campaign_number != {label:String}
  AND ({from:String} = '' OR campaign_number = {from:String});
DELETE FROM unifyhack_workspace.rpt_user_sync_status
WHERE tenant_id = {tenant:String} AND root_project_id = {root:String} AND campaign_number != {label:String}
  AND ({from:String} = '' OR campaign_number = {from:String});
INSERT INTO unifyhack_workspace.rpt_user_sync_status SELECT * FROM unifyhack_workspace.tmp_label_rpt_user_sync_status;
DROP TABLE unifyhack_workspace.tmp_label_rpt_user_sync_status;

-- rpt_registration_minute_counts
DROP TABLE IF EXISTS unifyhack_workspace.tmp_label_rpt_registration_minute_counts;
CREATE TABLE unifyhack_workspace.tmp_label_rpt_registration_minute_counts AS unifyhack_workspace.rpt_registration_minute_counts;
INSERT INTO unifyhack_workspace.tmp_label_rpt_registration_minute_counts
SELECT * REPLACE ({label:String} AS campaign_number) FROM unifyhack_workspace.rpt_registration_minute_counts
WHERE tenant_id = {tenant:String} AND root_project_id = {root:String} AND campaign_number != {label:String}
  AND ({from:String} = '' OR campaign_number = {from:String});
DELETE FROM unifyhack_workspace.rpt_registration_minute_counts
WHERE tenant_id = {tenant:String} AND root_project_id = {root:String} AND campaign_number != {label:String}
  AND ({from:String} = '' OR campaign_number = {from:String});
INSERT INTO unifyhack_workspace.rpt_registration_minute_counts SELECT * FROM unifyhack_workspace.tmp_label_rpt_registration_minute_counts;
DROP TABLE unifyhack_workspace.tmp_label_rpt_registration_minute_counts;

-- rpt_registration_location_cells
DROP TABLE IF EXISTS unifyhack_workspace.tmp_label_rpt_registration_location_cells;
CREATE TABLE unifyhack_workspace.tmp_label_rpt_registration_location_cells AS unifyhack_workspace.rpt_registration_location_cells;
INSERT INTO unifyhack_workspace.tmp_label_rpt_registration_location_cells
SELECT * REPLACE ({label:String} AS campaign_number) FROM unifyhack_workspace.rpt_registration_location_cells
WHERE tenant_id = {tenant:String} AND root_project_id = {root:String} AND campaign_number != {label:String}
  AND ({from:String} = '' OR campaign_number = {from:String});
DELETE FROM unifyhack_workspace.rpt_registration_location_cells
WHERE tenant_id = {tenant:String} AND root_project_id = {root:String} AND campaign_number != {label:String}
  AND ({from:String} = '' OR campaign_number = {from:String});
INSERT INTO unifyhack_workspace.rpt_registration_location_cells SELECT * FROM unifyhack_workspace.tmp_label_rpt_registration_location_cells;
DROP TABLE unifyhack_workspace.tmp_label_rpt_registration_location_cells;
