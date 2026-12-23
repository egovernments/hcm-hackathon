-- The issue log: what a reader should know about each area, found by fixed rules (no AI). One row per finding.
-- Each rule states its threshold. Reads the tables from facts.sql, area-checks.sql and procedure-checks.sql.
CREATE OR REPLACE TEMP TABLE issue_found AS
WITH place_of AS (SELECT DISTINCT campaign, campaign_type, country, state, lga, ward, facility FROM fact_facility_cycle),
lga_of AS (SELECT DISTINCT campaign, campaign_type, country, state, lga FROM place_of),
-- done and target: children for SMC, nets for bed nets, as in every status. No share where nobody sent a record in the whole cycle.
lga_done AS (SELECT campaign, cycle, lga, campaign_type = 'ITN' AS nets, coalesce(sum(records), 0) AS lga_records, sum(CASE WHEN campaign_type = 'ITN' THEN cov_nets ELSE cov_treated END)::BIGINT AS done,
  sum(CASE WHEN campaign_type = 'ITN' THEN target_nets ELSE target END)::BIGINT AS target FROM fact_performance GROUP BY 1, 2, 3, 4),
lga_cycle AS (SELECT *, CASE WHEN lga_records > 0 THEN done * 1.0 / nullif(target, 0) END AS cov FROM lga_done),
drops AS (SELECT a.campaign, a.lga, a.cov AS c1, b.cov AS c3, 10 * (a.done * b.target - b.done * a.target) >= a.target * b.target AS fell -- in whole numbers, so that exactly 10 points counts
  FROM lga_cycle a JOIN lga_cycle b ON b.campaign = a.campaign AND b.lga = a.lga AND b.cycle = 'Cycle 3' WHERE a.cycle = 'Cycle 1' AND a.cov IS NOT NULL AND b.cov IS NOT NULL),
found AS (
  -- a whole LGA under the Low limit (70% of target) in a cycle
  SELECT campaign, cycle, lga, NULL AS facility, NULL AS ward, 'Low coverage' AS theme, 'High' AS priority, printf('Reached %d%% of target (%d of %d%s)', round(cov * 100)::INTEGER, done, target, CASE WHEN nets THEN ' nets' ELSE '' END) AS finding, NULL AS own FROM lga_cycle, report_setting WHERE cov < low_under
  -- a whole LGA without a record in a cycle: nothing is known, so no percentage
  UNION ALL SELECT campaign, cycle, lga, NULL, NULL, 'Not reported', 'High', 'No records', NULL FROM lga_cycle WHERE lga_records = 0
  -- coverage fell by 10 points or more between the first and the last cycle
  UNION ALL SELECT campaign, 'All cycles', lga, NULL, NULL, 'Falling coverage', 'High', printf('From %d%% of target in cycle 1 to %d%% in cycle 3', round(c1 * 100)::INTEGER, round(c3 * 100)::INTEGER), NULL FROM drops WHERE fell
  -- the outlier rule of area-checks.sql
  UNION ALL SELECT campaign, 'All cycles', lga, NULL, ward, CASE check_name WHEN 'Visits refused' THEN 'Refusals' WHEN 'Households not visited' THEN 'Households missed' ELSE 'Visits without success' END, 'High', reason, reason_own FROM fact_area_check WHERE flagged = 1
  -- facility status, unless its whole LGA is low already
  UNION ALL SELECT f.campaign, f.cycle, f.lga, f.facility, NULL, CASE performance_status WHEN 'Low' THEN 'Low coverage' ELSE performance_status END, CASE performance_status WHEN 'No target' THEN 'Low' WHEN 'Not reported' THEN 'High' ELSE 'Medium' END,
    CASE performance_status WHEN 'Not reported' THEN 'No visits reached the server' WHEN 'Low activity' THEN printf('Only %d records in the cycle', records::BIGINT) WHEN 'No target' THEN printf('%d records but no target, so no coverage', records::BIGINT) ELSE printf('Reached %d%% of target', round(coverage * 100)::INTEGER) END, NULL
    FROM fact_facility_cycle f JOIN lga_cycle l ON l.campaign = f.campaign AND l.cycle = f.cycle AND l.lga = f.lga WHERE performance_status IN ('Not reported', 'Low activity', 'No target') OR (performance_status = 'Low' AND l.cov >= (SELECT low_under FROM report_setting))
  UNION ALL SELECT campaign, cycle, lga, facility, NULL, 'Over 100% of target', 'Medium', printf('Reached %d%% of target: the target may be too low', round(coverage * 100)::INTEGER), NULL FROM fact_facility_cycle WHERE coverage > 1.05
  -- a facility at zero on any campaign day
  UNION ALL SELECT campaign, cycle, lga, facility, NULL, 'Out of stock', 'High', printf('%s at zero at the end of %d campaign days', product, count(*)), NULL FROM fact_stock_day WHERE stocked_out = 1 GROUP BY campaign, cycle, lga, facility, product
  -- counted stock more than 5% away from the records
  UNION ALL SELECT campaign, cycle, lga, facility, NULL, 'Stock does not add up', 'High', printf('%s: %d expected, %d counted', product, expected::BIGINT, counted::BIGINT), NULL FROM fact_stock_balance WHERE stock_check = 'Does not add up'
  UNION ALL SELECT campaign, cycle, lga, facility, NULL, 'Not syncing', 'High', printf('%d distributor%s never synced, or stopped: the visits not synced are missing from every number here', count(*), CASE WHEN count(*) = 1 THEN '' ELSE 's' END), NULL FROM fact_sync_cycle WHERE sync_status IN ('Never synced', 'Stopped syncing') GROUP BY campaign, cycle, lga, facility
  -- a facility and day where 10% of records or more are duplicates
  UNION ALL SELECT campaign, cycle, lga, facility, NULL, 'Duplicate records', 'Medium', printf('%d duplicates among %d records on %s', sum(duplicates)::BIGINT, sum(records)::BIGINT, date::VARCHAR), NULL FROM fact_performance GROUP BY campaign, cycle, lga, facility, date HAVING sum(duplicates) >= 0.1 * sum(records) AND sum(records) >= 30
  -- the stronger results of the procedure checks, without naming a distributor
  UNION ALL SELECT campaign, cycle, lga, facility, NULL, 'Records worth checking', 'Medium', printf('%s: %d distributor%s. A reason to ask, not proof of a mistake', lower(string_agg(DISTINCT procedure_check, ', ' ORDER BY procedure_check)), count(DISTINCT distributor), CASE WHEN count(DISTINCT distributor) = 1 THEN '' ELSE 's' END), NULL
    FROM fact_procedure_finding WHERE level = 'Not possible live' OR (level = 'Worth checking' AND procedure_check <> 'Too fast') GROUP BY campaign, cycle, lga, facility
  -- half of a facility's nets or more without a scanned code
  UNION ALL SELECT campaign, cycle, lga, facility, NULL, 'Net codes not scanned', 'Medium', printf('%d of %d nets typed by hand or without a code', sum(nets_manual + nets_no_code)::BIGINT, sum(nets)::BIGINT), NULL FROM fact_performance WHERE campaign_type = 'ITN' GROUP BY campaign, cycle, lga, facility HAVING sum(nets_manual + nets_no_code) >= 0.5 * sum(nets)
)
SELECT 'ISS-' || lpad(row_number() OVER (ORDER BY f.campaign, f.cycle, f.lga, f.ward NULLS FIRST, f.facility NULLS FIRST, f.theme, f.finding)::VARCHAR, 3, '0') AS id, 'ng.state' AS tenantid, f.campaign, l.campaign_type, f.cycle, l.country, l.state, f.lga, coalesce(f.ward, p.ward) AS ward, f.facility,
  CASE WHEN f.facility IS NOT NULL THEN f.facility WHEN f.ward IS NOT NULL THEN f.ward ELSE f.lga END AS issue_place, f.theme, f.priority, f.finding,
  -- The area checks compare with the whole campaign, so they bring their own note without it. All other rules quote only their own area.
  CASE WHEN f.lga IS NULL THEN NULL WHEN f.theme IN ('Refusals', 'Households missed', 'Visits without success') THEN f.own ELSE f.finding END AS finding_own
FROM found f JOIN lga_of l ON l.lga = f.lga LEFT JOIN place_of p ON p.facility = f.facility ORDER BY 1;

-- The day each issue could first be seen, using only what had happened by the end of that day, so that a replay of Day 01 does not show later
-- problems. An issue about all cycles is known only after the last one. Issues that had cleared by the end of the cycle are kept only
-- where the rule above still finds them (a duplicate burst, a stock-out).
CREATE OR REPLACE TEMP TABLE facility_so_far AS
SELECT *, sum(done) OVER w AS done_so_far, sum(target) OVER w AS target_so_far, sum(poor) OVER w AS poor_so_far, sum(nets) OVER w AS nets_so_far FROM (
  SELECT campaign, cycle, lga, facility, daynumber, sum(CASE WHEN campaign_type = 'ITN' THEN coalesce(nets, 0) ELSE coalesce(treated, 0) END) AS done, sum(CASE WHEN campaign_type = 'ITN' THEN target_nets ELSE target END) AS target,
    sum(coalesce(nets_manual, 0) + coalesce(nets_no_code, 0)) AS poor, sum(coalesce(nets, 0)) AS nets FROM fact_performance GROUP BY ALL) WINDOW w AS (PARTITION BY facility, cycle ORDER BY daynumber);
CREATE OR REPLACE TABLE fact_issue AS
WITH first_day AS (
  SELECT 'Low coverage' AS theme, campaign, cycle, lga AS place, min(daynumber) AS day FROM fact_lga_day WHERE lga_status_to_date = 'Low' GROUP BY 2, 3, 4
  UNION ALL SELECT 'Low coverage', campaign, cycle, facility, min(daynumber) FROM facility_so_far, report_setting WHERE done_so_far * 1.0 / nullif(target_so_far, 0) < low_under GROUP BY 2, 3, 4
  UNION ALL SELECT 'Over 100% of target', campaign, cycle, facility, min(daynumber) FROM facility_so_far WHERE done_so_far * 1.0 / nullif(target_so_far, 0) > 1.05 GROUP BY 2, 3, 4
  UNION ALL SELECT 'Net codes not scanned', campaign, cycle, facility, min(daynumber) FROM facility_so_far WHERE poor_so_far >= 0.5 * nets_so_far AND nets_so_far >= 30 GROUP BY 2, 3, 4
  UNION ALL SELECT t.theme, f.campaign, f.cycle, f.facility, 1 FROM fact_facility_cycle f, (VALUES ('Not reported'), ('Low activity'), ('No target')) t(theme)
  UNION ALL SELECT DISTINCT 'Not reported', campaign, cycle, lga, 1 FROM fact_performance
  UNION ALL SELECT 'Out of stock', s.campaign, s.cycle, s.facility, min(right(s.campaign_day, 2)::INTEGER) FROM fact_stock_day s WHERE stocked_out = 1 GROUP BY 2, 3, 4
  UNION ALL SELECT 'Not syncing', campaign, cycle, facility, min(coalesce(last_day_synced, 0) + 3) FROM fact_sync_cycle WHERE sync_status IN ('Never synced', 'Stopped syncing') GROUP BY 2, 3, 4
  UNION ALL SELECT 'Duplicate records', campaign, cycle, facility, min(daynumber) FROM (SELECT campaign, cycle, facility, daynumber FROM fact_performance GROUP BY ALL HAVING sum(duplicates) >= 0.1 * sum(records) AND sum(records) >= 30) GROUP BY 2, 3, 4
), last_day AS (SELECT cycle, campaign, max(daynumber) AS day FROM fact_performance GROUP BY 1, 2)
SELECT i.*, CASE WHEN i.cycle = 'All cycles' THEN NULL ELSE least(coalesce(f.day, l.day), l.day) END AS known_day_number,
  CASE WHEN i.cycle = 'All cycles' THEN 'Known after the last cycle' ELSE 'Day ' || lpad(least(coalesce(f.day, l.day), l.day)::VARCHAR, 2, '0') END AS known_day,
  CASE WHEN i.theme = 'Duplicate records' THEN 'Happened on one day' WHEN i.theme = 'Out of stock' AND NOT EXISTS (SELECT 1 FROM fact_stock_day s WHERE s.facility = i.facility AND s.cycle = i.cycle AND s.stocked_out = 1 AND right(s.campaign_day, 2)::INTEGER = l.day) THEN 'Over by the last day' ELSE 'Still there at the end' END AS state_at_end,
  CASE i.theme WHEN 'Low coverage' THEN 'Check phone syncs, then plan a mop-up' WHEN 'Falling coverage' THEN 'Ask the teams what changed between cycles' WHEN 'Households missed' THEN 'Plan a mop-up; nomadic households may have moved' WHEN 'Refusals' THEN 'Talk with community leaders'
    WHEN 'Visits without success' THEN 'Look at the reasons for not treating' WHEN 'Not reported' THEN CASE WHEN i.facility IS NULL THEN 'Call the facilities; check phone syncs' ELSE 'Call the facility; check phone syncs' END WHEN 'Low activity' THEN 'Call the facility; check phone syncs' WHEN 'No target' THEN 'Ask for the facility''s target' WHEN 'Over 100% of target' THEN 'Check the target, then duplicates'
    WHEN 'Out of stock' THEN 'Send stock, or move it from a facility nearby' WHEN 'Stock does not add up' THEN 'Count again and check the waybills' WHEN 'Not syncing' THEN 'Reach the distributors and sync their phones' WHEN 'Duplicate records' THEN 'Remove the repeated records'
    WHEN 'Net codes not scanned' THEN 'Check the scanner and show the team how to scan' ELSE 'Talk with the team; there may be a good reason' END AS next_step
FROM issue_found i LEFT JOIN last_day l ON l.campaign = i.campaign AND l.cycle = i.cycle LEFT JOIN first_day f ON f.theme = i.theme AND f.campaign = i.campaign AND f.cycle = i.cycle AND f.place = i.issue_place ORDER BY i.id;
