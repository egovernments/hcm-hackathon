-- Reporting tables over the registry. Every fact carries the same place, campaign and day columns, so any report can be
-- filtered (and any role limited) at every place level without a join. A level that does not apply is NULL: a state
-- warehouse has no ward. Statements are split on ";" + newline.

-- The limits behind every status band, in one place. Both are settings to agree with each campaign.
CREATE OR REPLACE TABLE report_setting AS SELECT 0.7 AS low_under, 0.95 AS high_from, 10 AS low_activity_under;

-- The campaigns that count. A test campaign (campaign.istest) is left out here: places, households, stock, syncs and visits all come through this
-- view. fact_task also asks for the visit's own project, since a test can be done in a place of a real campaign. fact_visit_left_out says how many.
CREATE OR REPLACE VIEW v_campaign AS SELECT * FROM campaign WHERE NOT coalesce(istest, false);

CREATE OR REPLACE VIEW v_place AS
SELECT p.code AS localitycode, p.country, p.state, p.lga, p.ward, p.facility, p.community, c.id AS campaignid, c.name AS campaign, c.type AS campaign_type
FROM place p JOIN v_campaign c ON c.id = p.campaignid;

CREATE OR REPLACE TABLE fact_household AS
SELECT h.id, h.tenantid, h.numberofmembers, h.addressid, h.householdtype, h.createdtime, d.id AS distributor, d.team, p.*,
  EXISTS (SELECT 1 FROM household_member m WHERE m.householdid = h.id AND m.isheadofhousehold AND m.isdeleted = false) AS has_head
FROM household h JOIN v_place p ON p.localitycode = h.localitycode LEFT JOIN distributor d ON d.localitycode = h.localitycode
WHERE h.isdeleted = false ORDER BY h.createdtime;

CREATE OR REPLACE VIEW fact_address AS SELECT a.id, a.tenantid, a.latitude, a.longitude, a.locationaccuracy, a.city, a.wardcode, p.* FROM address a JOIN v_place p ON p.localitycode = a.localitycode;
CREATE OR REPLACE VIEW fact_member AS SELECT m.id, m.tenantid, m.householdid, m.individualid, m.isheadofhousehold, m.createdtime, p.* FROM household_member m JOIN v_place p ON p.localitycode = m.localitycode WHERE m.isdeleted = false;
CREATE OR REPLACE VIEW fact_individual AS SELECT i.id, i.tenantid, i.dateofbirth, i.gender, i.mobilenumber, i.createdtime, p.* FROM individual i JOIN v_place p ON p.localitycode = i.localitycode WHERE i.isdeleted = false;
CREATE OR REPLACE VIEW fact_beneficiary AS SELECT b.id, b.tenantid, b.projectid, b.dateofregistration, b.createdby AS distributor, coalesce(m.householdid, CASE WHEN b.campaignid LIKE 'ITN%' THEN b.beneficiaryid END) AS householdid, p.*
FROM project_beneficiary b JOIN v_place p ON p.localitycode = b.localitycode LEFT JOIN household_member m ON m.individualid = b.beneficiaryid AND m.isdeleted = false WHERE b.isdeleted = false;

CREATE OR REPLACE VIEW fact_project AS SELECT v.*, c.name AS campaign, c.type AS campaign_type, p.country, p.state, p.lga FROM v_project v JOIN v_campaign c ON c.id = v.root LEFT JOIN place p ON p.code = v.boundary;

-- One row per visit record, with who was visited, the campaign day (by the phone's clock) and any data problem found in it.
-- duplicate: the child or household was already treated in this cycle, or the same result was entered again on the same day.
-- A second visit after "absent" or "refused" is not a duplicate, so a treatment on it counts.
CREATE OR REPLACE TABLE fact_task AS
WITH t AS (
  SELECT t.*, b.beneficiaryid, epoch_ms(t.clientcreatedtime)::DATE AS date, json_extract_string(t.additionaldetails, '$.reDose') = 'true' AS redose
  FROM project_task t JOIN project_beneficiary b ON b.id = t.projectbeneficiaryid WHERE t.isdeleted = false
    AND NOT EXISTS (SELECT 1 FROM v_project v JOIN campaign c ON c.id = v.root WHERE v.id = t.projectid AND c.istest) -- a test in a place of a real campaign
), x AS (
  SELECT t.*, p.* EXCLUDE (localitycode), cy.id AS cycleid, cy.name AS cycle, d.name AS campaign_day, d.id AS dayid,
    i.id AS childid, i.gender, datediff('day', i.dateofbirth, t.date) / 30.44 AS agemonths, i.id IS NOT NULL AND datediff('day', i.dateofbirth, t.date) < 90 AND i.dateofbirth >= DATE '2026-06-01' AS age_zero,
    m.householdid AS childhousehold
  FROM t JOIN v_place p ON p.localitycode = t.localitycode
  JOIN campaign_day d ON d.campaignid = p.campaignid AND d.date = t.date JOIN campaign_cycle cy ON cy.id = d.cycleid
  LEFT JOIN individual i ON i.id = t.beneficiaryid AND i.isdeleted = false
  LEFT JOIN household_member m ON m.individualid = t.beneficiaryid AND m.isdeleted = false
)
SELECT x.id, x.tenantid, x.projectid, x.projectbeneficiaryid, x.addressid, x.status,
  CASE x.status WHEN 'ADMINISTRATION_SUCCESS' THEN 'Treated' WHEN 'BENEFICIARY_REFUSED' THEN 'Refused' WHEN 'BENEFICIARY_ABSENT' THEN 'Absent' WHEN 'CLOSED_HOUSEHOLD' THEN 'House closed'
    WHEN 'INELIGIBLE' THEN 'Ineligible' WHEN 'BENEFICIARY_REFERRED' THEN 'Referred' WHEN 'BENEFICIARY_MIGRATED' THEN 'Migrated' WHEN 'BENEFICIARY_DIED' THEN 'Died'
    WHEN 'NOT_ADMINISTERED' THEN 'No stock' ELSE 'Vomited or failed' END AS outcome,
  x.plannedstartdate, x.actualstartdate, x.actualenddate, x.clientcreatedtime, x.createdtime, (x.createdtime - x.clientcreatedtime) / 3600000.0 AS synchours, x.redose,
  x.date, x.campaign_day, x.dayid, x.cycle, x.cycleid, x.campaign, x.campaignid, x.campaign_type, x.country, x.state, x.lga, x.ward, x.facility, x.community, x.localitycode, x.createdby AS distributor, dd.team,
  x.latitude, x.longitude, x.locationaccuracy, coalesce(x.childhousehold, h.id) AS householdid, x.beneficiaryid, h.numberofmembers AS members, x.gender,
  CASE WHEN x.campaign_type <> 'SMC' THEN NULL WHEN x.childid IS NULL THEN 'Not known' WHEN x.age_zero THEN 'Age zero' WHEN x.agemonths < 12 THEN '03-11 months' WHEN x.agemonths < 60 THEN '12-59 months' ELSE 'Over 59 months' END AS child_age,
  EXISTS (SELECT 1 FROM side_effect s WHERE s.taskid = x.id AND s.isdeleted = false) AS has_side_effect,
  coalesce(bool_or(x.status = 'ADMINISTRATION_SUCCESS') OVER (PARTITION BY x.projectbeneficiaryid, x.cycleid ORDER BY x.clientcreatedtime, x.id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), false)
    OR row_number() OVER (PARTITION BY x.projectbeneficiaryid, x.cycleid, x.date, x.status ORDER BY x.clientcreatedtime, x.id) > 1 AS duplicate,
  x.latitude IS NULL OR x.longitude IS NULL AS missing_gps, h.id IS NOT NULL AND NOT h.has_head AS missing_head,
  x.campaign_type = 'SMC' AND x.childhousehold IS NULL AS missing_household, x.campaign_type = 'SMC' AND x.childid IS NULL AS missing_child,
  x.campaign_type = 'SMC' AND x.childid IS NOT NULL AND x.gender IS NULL AS missing_gender, coalesce(x.age_zero, false) AS age_zero, coalesce(x.agemonths >= 60, false) AS age_over_59
FROM x LEFT JOIN fact_household h ON h.id = CASE WHEN x.campaign_type = 'SMC' THEN x.childhousehold ELSE x.beneficiaryid END
LEFT JOIN distributor dd ON dd.id = x.createdby
ORDER BY x.clientcreatedtime, x.id;
ALTER TABLE fact_task ADD COLUMN has_issue BOOLEAN;
UPDATE fact_task SET has_issue = duplicate OR missing_gps OR missing_head OR missing_household OR missing_child OR missing_gender OR age_zero OR age_over_59;

CREATE OR REPLACE TABLE fact_resource AS
SELECT r.id, r.tenantid, r.productvariantid, v.name AS product, r.taskid, r.quantity, r.isdelivered, r.reasonifnotdelivered, r.codeentry,
  CASE r.codeentry WHEN 'SCANNED' THEN 'Scanned' WHEN 'MANUAL' THEN 'Typed by hand' WHEN 'MISSING' THEN 'Missing' END AS net_code_entry,
  t.clientcreatedtime, t.duplicate, t.date, t.campaign_day, t.cycle, t.campaign, t.campaign_type, t.country, t.state, t.lga, t.ward, t.facility, t.community, t.distributor, t.team
FROM task_resource r JOIN fact_task t ON t.id = r.taskid JOIN product_variant v ON v.id = r.productvariantid WHERE r.isdeleted = false ORDER BY t.clientcreatedtime, r.id;

CREATE OR REPLACE TABLE fact_side_effect AS
SELECT s.id, s.tenantid, s.taskid, s.symptoms, s.clientcreatedtime, t.date, t.campaign_day, t.cycle, t.campaign, t.campaign_type, t.country, t.state, t.lga, t.ward, t.facility, t.community, t.distributor, t.team
FROM side_effect s JOIN fact_task t ON t.id = s.taskid WHERE s.isdeleted = false;
CREATE OR REPLACE TABLE fact_referral AS
SELECT s.id, s.tenantid, s.projectid, s.projectbeneficiaryid, s.recipienttype, s.reason, s.clientcreatedtime, t.date, t.campaign_day, t.cycle, t.campaign, t.campaign_type, t.country, t.state, t.lga, t.ward, t.facility, t.community, t.distributor, t.team
FROM referral s JOIN fact_task t ON t.id = s.taskid WHERE s.isdeleted = false;

-- Targets beside activity: one row per community and campaign day so far, there whether or not anyone worked that day.
-- The day's target is the community's target divided by the campaign's days.
CREATE OR REPLACE TABLE fact_performance AS
WITH a AS (
  SELECT localitycode, dayid, count(*) AS records, count(*) FILTER (outcome = 'Treated') AS treated, count(DISTINCT projectbeneficiaryid) FILTER (outcome = 'Treated' AND NOT duplicate) AS treated_once, count(*) FILTER (outcome <> 'Treated') AS not_treated,
    count(*) FILTER (outcome = 'Absent') AS absent, count(*) FILTER (outcome = 'Refused') AS refused, count(*) FILTER (outcome = 'Ineligible') AS ineligible, count(*) FILTER (outcome = 'Referred') AS referred,
    count(*) FILTER (outcome = 'Died') AS died, count(*) FILTER (outcome = 'Migrated') AS migrated, count(*) FILTER (outcome = 'House closed') AS house_closed, count(*) FILTER (outcome = 'No stock') AS no_stock,
    count(*) FILTER (outcome = 'Vomited or failed') AS failed, count(*) FILTER (redose) AS redose, count(DISTINCT householdid) AS households_visited,
    sum(members) FILTER (outcome = 'Treated' AND campaign_type = 'ITN' AND NOT duplicate) AS people_covered,
    count(*) FILTER (duplicate) AS duplicates, count(*) FILTER (missing_gps) AS missing_gps, count(*) FILTER (missing_head) AS missing_head, count(*) FILTER (missing_household) AS missing_household,
    count(*) FILTER (missing_child) AS missing_child, count(*) FILTER (missing_gender) AS missing_gender, count(*) FILTER (age_zero) AS age_zero, count(*) FILTER (age_over_59) AS age_over_59, count(*) FILTER (has_issue) AS records_with_issue
  FROM fact_task GROUP BY 1, 2
), q AS (
  SELECT t.localitycode, t.dayid, sum(r.quantity) FILTER (r.productvariantid = 'PVAR-ITN') AS nets, count(DISTINCT t.id) FILTER (r.productvariantid = 'PVAR-SPAQ-3-11' AND r.isdelivered) AS spaq1, count(DISTINCT t.id) FILTER (r.productvariantid = 'PVAR-SPAQ-12-59' AND r.isdelivered) AS spaq2,
    count(*) FILTER (r.codeentry = 'SCANNED') AS nets_scanned, count(*) FILTER (r.codeentry = 'MANUAL') AS nets_manual, count(*) FILTER (r.codeentry = 'MISSING') AS nets_no_code
  FROM fact_resource r JOIN fact_task t ON t.id = r.taskid GROUP BY 1, 2 -- fact_resource: without the deleted rows
)
SELECT m.localitycode || '-' || d.id AS id, m.tenantid, d.date, d.name AS campaign_day, d.number AS daynumber, cy.id AS cycleid, cy.name AS cycle, p.*, dd.id AS distributor, dd.team,
  m.target / cy.days AS target, m.targetpopulation / cy.days AS target_people, m.targethouseholds / cy.days AS target_households, m.targetnets / cy.days AS target_nets,
  a.* EXCLUDE (localitycode, dayid), q.* EXCLUDE (localitycode, dayid)
FROM microplan_target m JOIN campaign_cycle cy ON cy.id = m.cycleid JOIN campaign_day d ON d.cycleid = m.cycleid AND d.elapsed JOIN v_place p ON p.localitycode = m.localitycode
LEFT JOIN distributor dd ON dd.localitycode = m.localitycode LEFT JOIN a ON a.localitycode = m.localitycode AND a.dayid = d.id LEFT JOIN q ON q.localitycode = m.localitycode AND q.dayid = d.id
ORDER BY d.date, 1;

-- The coverage rule: a percentage of a target uses only facilities that have a target in that cycle, in the top as well as the bottom.
-- cov_* is what they did (the top of every such percentage). *_without_target is the rest: shown beside the percentage, never inside it.
-- The other way round, a place with a target and no records stays in the bottom. This table starts from the targets, so such a place keeps its rows;
-- target_without_records says how much of the target that is.
CREATE OR REPLACE TABLE fact_performance AS
SELECT x.* EXCLUDE (nets_), CASE WHEN has_target THEN coalesce(records, 0) ELSE 0 END AS cov_records, CASE WHEN has_target THEN coalesce(treated, 0) ELSE 0 END AS cov_treated, CASE WHEN has_target THEN coalesce(treated_once, 0) ELSE 0 END AS cov_treated_once,
  CASE WHEN has_target THEN nets_ ELSE 0 END AS cov_nets, CASE WHEN has_target AND campaign_type = 'ITN' THEN coalesce(households_visited, 0) ELSE 0 END AS cov_households, CASE WHEN has_target THEN coalesce(people_covered, 0) ELSE 0 END AS cov_people,
  CASE WHEN has_records THEN 0 ELSE coalesce(target, 0) END AS target_without_records, CASE WHEN has_records THEN 0 ELSE coalesce(target_nets, 0) END AS target_nets_without_records,
  CASE WHEN has_target THEN 0 ELSE coalesce(records, 0) END AS records_without_target, CASE WHEN has_target THEN 0 ELSE coalesce(treated, 0) END AS treated_without_target, CASE WHEN has_target THEN 0 ELSE nets_ END AS nets_without_target
FROM (SELECT *, coalesce(nets, 0) AS nets_, coalesce(sum(target) OVER (PARTITION BY facility, cycleid), 0) > 0 AS has_target, coalesce(sum(records) OVER (PARTITION BY localitycode, cycleid), 0) > 0 AS has_records FROM fact_performance) x ORDER BY date, id;

-- Running totals and the whole target, for one day or many: the pack takes the largest value per community and cycle, so choosing days never
-- counts the whole target twice.
CREATE OR REPLACE TABLE fact_performance AS
SELECT p.*, m.target AS target_whole, m.targetnets AS target_nets_whole, p.localitycode || p.cycleid AS community_cycle,
  sum(coalesce(p.treated, 0)) OVER w AS treated_to_date, sum(p.cov_treated) OVER w AS cov_treated_to_date, CASE WHEN p.campaign_type = 'ITN' THEN sum(p.cov_nets) OVER w END AS cov_nets_to_date, CASE WHEN p.campaign_type = 'ITN' THEN sum(coalesce(p.nets, 0)) OVER w END AS nets_to_date
FROM fact_performance p JOIN microplan_target m ON m.localitycode = p.localitycode AND m.cycleid = p.cycleid
WINDOW w AS (PARTITION BY p.localitycode, p.cycleid ORDER BY p.date) ORDER BY p.date, p.id;

-- Visits left out of "Visit records", and why. It is what fact_performance doesn't hold, so nothing can go missing without a row here:
-- visits received = visit records + visits left out. A deleted visit is not one of them. The place is empty when the visit names none we know.
-- One row per visit, so that none counts as 0. Its own number, not the visit's: those are numbered in the order they were made.
CREATE OR REPLACE TABLE fact_visit_left_out AS
WITH t AS (SELECT *, epoch_ms(clientcreatedtime)::DATE AS date FROM project_task WHERE isdeleted IS DISTINCT FROM true),
counted AS (SELECT f.id FROM fact_task f JOIN fact_performance p ON p.localitycode = f.localitycode AND p.date = f.date AND p.cycleid = f.cycleid),
x AS (
  SELECT t.id, t.tenantid, t.date, coalesce(pc.name, c.name) AS campaign, coalesce(pc.type, c.type) AS campaign_type, p.country, p.state, p.lga, p.ward, p.facility, p.community,
    CASE WHEN coalesce(c.istest, false) OR coalesce(pc.istest, false) THEN 'Test campaign' WHEN t.isdeleted IS NULL THEN 'Not known whether deleted' WHEN b.id IS NULL THEN 'Child or household not found'
      WHEN t.localitycode IS NULL OR t.localitycode = '' THEN 'No place recorded' WHEN p.code IS NULL THEN 'Place not in the list of places' WHEN t.date IS NULL THEN 'No date recorded'
      WHEN d.id IS NULL THEN 'Outside the campaign days' WHEN NOT d.elapsed THEN 'Campaign day still to come' WHEN m.localitycode IS NULL THEN 'Place not in the target plan' ELSE 'Other' END AS left_out_reason
  FROM t LEFT JOIN v_project v ON v.id = t.projectid LEFT JOIN campaign pc ON pc.id = v.root LEFT JOIN place p ON p.code = t.localitycode LEFT JOIN campaign c ON c.id = p.campaignid
  LEFT JOIN project_beneficiary b ON b.id = t.projectbeneficiaryid LEFT JOIN campaign_day d ON d.campaignid = p.campaignid AND d.date = t.date LEFT JOIN microplan_target m ON m.localitycode = p.code AND m.cycleid = d.cycleid
  WHERE NOT EXISTS (SELECT 1 FROM counted k WHERE k.id = t.id)
)
SELECT 'LEFT-' || row_number() OVER (ORDER BY md5(id)) AS id, x.* EXCLUDE (id) FROM x ORDER BY md5(x.id);

-- One row per facility and cycle: the full target, the target so far, and the status band.
-- Coverage for the band: SMC, treated / target so far. Bed nets, nets given / target nets so far.
CREATE OR REPLACE TABLE fact_facility_cycle AS
WITH f AS (
  SELECT tenantid, facility, cycleid, cycle, campaign, campaign_type, campaignid, country, state, lga, ward, sum(coalesce(records, 0)) AS records, sum(coalesce(treated, 0)) AS treated,
    sum(target) AS target_so_far, sum(CASE WHEN campaign_type = 'ITN' THEN target_nets ELSE target END) AS band_target, sum(CASE WHEN campaign_type = 'ITN' THEN coalesce(nets, 0) ELSE coalesce(treated, 0) END) AS band_done
  FROM fact_performance GROUP BY ALL
), g AS (SELECT p.facility, m.cycleid, sum(m.target) AS campaign_target, sum(m.targetnets) AS campaign_target_nets FROM microplan_target m JOIN place p ON p.code = m.localitycode GROUP BY 1, 2)
SELECT f.facility || '-' || f.cycleid AS id, f.*, g.campaign_target, g.campaign_target_nets, band_done * 1.0 / nullif(band_target, 0) AS coverage, x.latitude, x.longitude,
  CASE WHEN f.records = 0 THEN 'Not reported' WHEN f.records < z.low_activity_under THEN 'Low activity' WHEN coalesce(band_target, 0) = 0 THEN 'No target'
    WHEN band_done * 1.0 / band_target < z.low_under THEN 'Low' WHEN band_done * 1.0 / band_target < z.high_from THEN 'Moderate' ELSE 'High' END AS performance_status
FROM f JOIN g ON g.facility = f.facility AND g.cycleid = f.cycleid JOIN facility x ON x.name = f.facility CROSS JOIN report_setting z ORDER BY 1;
ALTER TABLE fact_performance ADD COLUMN performance_status VARCHAR;
UPDATE fact_performance p SET performance_status = c.performance_status FROM fact_facility_cycle c WHERE c.facility = p.facility AND c.cycleid = p.cycleid;
-- The same bands for one day alone
ALTER TABLE fact_performance ADD COLUMN day_status VARCHAR;
UPDATE fact_performance p SET day_status = CASE WHEN x.n = 0 THEN 'Not reported' WHEN x.n < z.low_activity_under THEN 'Low activity' WHEN coalesce(x.t, 0) = 0 THEN 'No target' WHEN x.v * 1.0 / x.t < z.low_under THEN 'Low' WHEN x.v * 1.0 / x.t < z.high_from THEN 'Moderate' ELSE 'High' END
FROM (SELECT facility, date, sum(coalesce(records, 0)) AS n, sum(CASE WHEN campaign_type = 'ITN' THEN target_nets ELSE target END) AS t, sum(CASE WHEN campaign_type = 'ITN' THEN coalesce(nets, 0) ELSE coalesce(treated, 0) END) AS v FROM fact_performance GROUP BY 1, 2) x CROSS JOIN report_setting z
WHERE x.facility = p.facility AND x.date = p.date;

-- The same bands for a whole LGA or district: for each day, and for the cycle up to that day
CREATE OR REPLACE TABLE fact_lga_day AS
WITH d AS (
  SELECT tenantid, campaign, campaign_type, campaignid, cycle, cycleid, campaign_day, daynumber, date, country, state, lga, sum(coalesce(records, 0)) AS records,
    sum(CASE WHEN campaign_type = 'ITN' THEN target_nets ELSE target END) AS band_target, sum(CASE WHEN campaign_type = 'ITN' THEN cov_nets ELSE cov_treated END) AS band_done, sum(treated_without_target) AS lga_without_target
  FROM fact_performance GROUP BY ALL
), x AS (SELECT *, sum(records) OVER w AS records_to_date, sum(band_target) OVER w AS target_to_date, sum(band_done) OVER w AS done_to_date FROM d WINDOW w AS (PARTITION BY lga, cycleid ORDER BY daynumber))
SELECT lga || '/' || cycleid || '/' || daynumber AS id, x.*, round(100.0 * band_done / nullif(band_target, 0), 1) AS day_percent, round(100.0 * done_to_date / nullif(target_to_date, 0), 1) AS to_date_percent,
  CASE WHEN records = 0 THEN 'Not reported' WHEN records < z.low_activity_under THEN 'Low activity' WHEN coalesce(band_target, 0) = 0 THEN 'No target' WHEN band_done * 1.0 / band_target < z.low_under THEN 'Low' WHEN band_done * 1.0 / band_target < z.high_from THEN 'Moderate' ELSE 'High' END AS lga_day_status,
  CASE WHEN records_to_date = 0 THEN 'Not reported' WHEN records_to_date < z.low_activity_under THEN 'Low activity' WHEN coalesce(target_to_date, 0) = 0 THEN 'No target' WHEN done_to_date * 1.0 / target_to_date < z.low_under THEN 'Low' WHEN done_to_date * 1.0 / target_to_date < z.high_from THEN 'Moderate' ELSE 'High' END AS lga_status_to_date
FROM x CROSS JOIN report_setting z ORDER BY date, 1;
ALTER TABLE fact_performance ADD COLUMN lga_status VARCHAR;
UPDATE fact_performance p SET lga_status = l.lga_status_to_date FROM (SELECT DISTINCT ON (lga, cycleid) lga, cycleid, lga_status_to_date FROM fact_lga_day ORDER BY lga, cycleid, daynumber DESC) l WHERE l.lga = p.lga AND l.cycleid = p.cycleid;

-- One row per problem found in a visit record. A record with two problems is here twice.
CREATE OR REPLACE TABLE fact_quality_issue AS
SELECT t.id || '/' || u.issue AS id, t.tenantid, t.id AS record_id, u.issue, u.severity, t.clientcreatedtime, t.date, t.campaign_day, t.cycle, t.campaign, t.campaign_type, t.country, t.state, t.lga, t.ward, t.facility, t.community, t.distributor, t.team
FROM fact_task t, LATERAL (VALUES ('Duplicate record', 'High', t.duplicate), ('Missing household link', 'High', t.missing_household), ('Missing child record', 'High', t.missing_child), ('Age over 59 months', 'High', t.age_over_59),
  ('Age zero', 'Medium', t.age_zero), ('Missing gender', 'Medium', t.missing_gender), ('Missing household head', 'Medium', t.missing_head), ('Missing GPS', 'Low', t.missing_gps)) u(issue, severity, bad)
WHERE u.bad ORDER BY 1;

-- Sync: one row per distributor and campaign day so far
CREATE OR REPLACE TABLE fact_sync_day AS
SELECT s.id, s.tenantid, s.date, s.number AS daynumber, d.name AS campaign_day, cy.id AS cycleid, cy.name AS cycle, p.*, s.distributor, dd.team, s.synced, CASE WHEN s.synced THEN 'Y' ELSE 'N' END AS synced_yn, s.syncedat, s.firstsyncedat, s.synced AND s.firstsyncedat < epoch_ms(s.date::TIMESTAMP) + 17 * 3600000 AS synced_by_17,
  coalesce(n.records, 0) AS records, coalesce(n.late, 0) AS late_records
FROM distributor_sync s JOIN campaign_day d ON d.id = s.dayid JOIN campaign_cycle cy ON cy.id = s.cycleid JOIN v_place p ON p.localitycode = s.localitycode JOIN distributor dd ON dd.id = s.distributor
LEFT JOIN (SELECT distributor, dayid, count(*) AS records, count(*) FILTER (epoch_ms(createdtime)::DATE > date) AS late FROM fact_task GROUP BY 1, 2) n ON n.distributor = s.distributor AND n.dayid = s.dayid
ORDER BY s.date, s.id;
CREATE OR REPLACE TABLE fact_sync_cycle AS
WITH x AS (
  SELECT tenantid, distributor, team, cycleid, cycle, campaign, campaign_type, campaignid, country, state, lga, ward, facility, community, count(*) AS days_due, count(*) FILTER (synced) AS days_synced,
    max(daynumber) AS today, max(daynumber) FILTER (synced) AS last_day_synced, max(date) FILTER (synced) AS last_sync_date, sum(records) AS records FROM fact_sync_day GROUP BY ALL)
SELECT distributor || '-' || cycleid AS id, *, today - coalesce(last_day_synced, 0) AS days_silent, coalesce(strftime(last_sync_date, '%Y-%m-%d'), 'Never') AS last_sync,
  CASE WHEN days_synced = 0 THEN 'Never synced' WHEN today - last_day_synced >= 3 THEN 'Stopped syncing' WHEN days_synced * 2 < days_due THEN 'Low (under half the days)' WHEN days_synced < days_due THEN 'Some days missed' ELSE 'Every day' END AS sync_status
FROM x ORDER BY 1;
-- Each distributor's last cycle, so that a count by status counts each distributor once
ALTER TABLE fact_sync_cycle ADD COLUMN latest BOOLEAN;
UPDATE fact_sync_cycle s SET latest = s.cycleid = (SELECT max(cycleid) FROM fact_sync_cycle x WHERE x.distributor = s.distributor);
ALTER TABLE fact_sync_day ADD COLUMN sync_status VARCHAR;
UPDATE fact_sync_day d SET sync_status = c.sync_status FROM fact_sync_cycle c WHERE c.distributor = d.distributor AND c.cycleid = d.cycleid;

-- Stock: movements, a daily ledger, and the count at the end of each cycle (stock_* tables come from scripts/lib/stock.mjs)
CREATE OR REPLACE TABLE fact_stock_movement AS
SELECT s.id, s.tenantid, s.date::DATE AS date, s.leg, s.fromnode AS from_place, s.tonode AS to_place, s.waybill, s.sent, s.received, s.lost, s.intransit AS in_transit, CASE WHEN s.intransit > 0 THEN 'On the way' ELSE 'Received' END AS movement_status,
  v.name AS product, cy.name AS cycle, coalesce(d.name, 'Before the campaign') AS campaign_day, p.*, dd.id AS distributor, dd.team
FROM stock_movement s JOIN product_variant v ON v.id = s.product JOIN campaign_cycle cy ON cy.id = s.cycleid JOIN v_place p ON p.localitycode = s.placecode
LEFT JOIN campaign_day d ON d.cycleid = s.cycleid AND d.date = s.date::DATE LEFT JOIN distributor dd ON dd.localitycode = s.placecode ORDER BY s.date, s.id;
CREATE OR REPLACE TABLE fact_stock_day AS
SELECT s.node || '/' || s.product || '/' || s.date AS id, s.tenantid, s.date::DATE AS date, s.level AS stock_level, s.nodename AS stock_place, s.received, s.returned_in, s.issued, s.used, s.returned_out, s.lost, s.closing,
  CASE WHEN s.level = '3 Health facility' AND d.id IS NOT NULL AND s.closing <= 0 THEN 1 ELSE 0 END AS stocked_out, v.name AS product, cy.name AS cycle, coalesce(d.name, 'Before the campaign') AS campaign_day, p.*, dd.id AS distributor, dd.team
FROM stock_day s JOIN product_variant v ON v.id = s.product JOIN campaign_cycle cy ON cy.id = s.cycleid JOIN v_place p ON p.localitycode = s.node
LEFT JOIN campaign_day d ON d.cycleid = s.cycleid AND d.date = s.date::DATE LEFT JOIN distributor dd ON dd.localitycode = s.node ORDER BY s.date, 1;
CREATE OR REPLACE TABLE fact_stock_balance AS
SELECT s.node || '/' || s.product || '/' || s.cycleid AS id, s.tenantid, s.level AS stock_level, s.nodename AS stock_place, s.opening, s.received, s.returned_in, s.issued, s.used, s.returned_out, s.lost, s.expected, s.counted, s.counted - s.expected AS difference,
  CASE WHEN abs(s.counted - s.expected) <= 0.05 * (s.opening + s.received) THEN 'Adds up' WHEN y.last_day_synced IS NULL AND y.distributor IS NOT NULL OR y.last_day_synced < y.today THEN 'Records not synced' ELSE 'Does not add up' END AS stock_check,
  v.name AS product, cy.name AS cycle, p.*, dd.id AS distributor, dd.team
FROM stock_balance s JOIN product_variant v ON v.id = s.product JOIN campaign_cycle cy ON cy.id = s.cycleid JOIN v_place p ON p.localitycode = s.node LEFT JOIN distributor dd ON dd.localitycode = s.node
LEFT JOIN fact_sync_cycle y ON y.distributor = dd.id AND y.cycleid = s.cycleid ORDER BY 1;

-- After the campaign. One row per child enrolled for SMC: which of the three cycles they were treated in.
CREATE OR REPLACE TABLE fact_child AS
SELECT b.*, c1, c2, c3, c1 + c2 + c3 AS cycles_treated, CASE c1 + c2 + c3 WHEN 3 THEN '3 of 3 cycles' WHEN 2 THEN '2 of 3 cycles' WHEN 1 THEN '1 of 3 cycles' ELSE 'Never treated' END AS doses
FROM (SELECT b.*, coalesce(t.c1, 0) AS c1, coalesce(t.c2, 0) AS c2, coalesce(t.c3, 0) AS c3 FROM fact_beneficiary b
  LEFT JOIN (SELECT projectbeneficiaryid, max(CASE WHEN cycle = 'Cycle 1' THEN 1 ELSE 0 END) AS c1, max(CASE WHEN cycle = 'Cycle 2' THEN 1 ELSE 0 END) AS c2, max(CASE WHEN cycle = 'Cycle 3' THEN 1 ELSE 0 END) AS c3
    FROM fact_task WHERE outcome = 'Treated' GROUP BY 1) t ON t.projectbeneficiaryid = b.id WHERE b.campaign_type = 'SMC') b ORDER BY b.id;
