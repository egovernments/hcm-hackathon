-- The procedure checks as reporting tables. The counting is in scripts/lib/procedure.mjs, the limits in procedure-settings.sql.
-- Exact positions here are for people inside the campaign only: see visibility.json.
CREATE OR REPLACE TABLE fact_task AS
SELECT t.*, p.capture_hours, p.busiest_minute, p.near_5, p.near_10, p.near_5_day, p.near_10_day, p.near_5_anyone, p.near_10_anyone, NOT t.duplicate AS checked,
  CASE WHEN t.duplicate THEN NULL WHEN p.busiest_minute >= (SELECT value FROM procedure_setting WHERE key = 'fast_impossible') THEN 'Not possible live' WHEN p.busiest_minute >= (SELECT value FROM procedure_setting WHERE key = 'fast_check') THEN CASE WHEN w.fast_times >= (SELECT value FROM procedure_setting WHERE key = 'fast_check_times') OR w.max_in_minute >= (SELECT value FROM procedure_setting WHERE key = 'fast_impossible') THEN 'Worth checking' ELSE '3 in a minute, once' END ELSE 'Normal' END AS entry_speed,
  strftime(epoch_ms(t.clientcreatedtime + (h.utc_offset_hours * 3600000)::BIGINT), '%H:00') AS capture_hour,
  p.has_location AND p.capture_hours = 'In working hours' AND p.busiest_minute < (SELECT value FROM procedure_setting WHERE key = 'fast_impossible') AS followed
FROM fact_task t LEFT JOIN p_record p ON p.id = t.id LEFT JOIN p_worker w ON w.distributor = t.distributor AND w.cycleid = t.cycleid JOIN procedure_hours h ON h.campaignid = t.campaignid ORDER BY t.clientcreatedtime, t.id;

CREATE OR REPLACE TABLE fact_procedure_worker AS
SELECT w.distributor || '-' || w.cycleid AS id, 'ng.state' AS tenantid, w.* EXCLUDE (dayid, spot_lat, spot_lon), round(100 * share_points_5, 1) AS percent_5, round(100 * share_points_10, 1) AS percent_10, round(w.spot_lat, 3) || ' ' || round(w.spot_lon, 3) AS spot_rounded, w.spot_lat AS latitude, w.spot_lon AS longitude, cy.name AS cycle, dd.team, p.*
FROM p_worker w JOIN campaign_cycle cy ON cy.id = w.cycleid JOIN distributor dd ON dd.id = w.distributor JOIN v_place p ON p.localitycode = dd.localitycode ORDER BY 1;

CREATE OR REPLACE TABLE fact_procedure_day AS
SELECT w.distributor || '-' || w.dayid AS id, 'ng.state' AS tenantid, w.* EXCLUDE (spot_lat, spot_lon, coordinates), round(100 * share_points_5, 1) AS percent_5, round(100 * share_points_10, 1) AS percent_10, d.date, d.name AS campaign_day, cy.name AS cycle, dd.team, p.*
FROM p_day w JOIN campaign_day d ON d.id = w.dayid JOIN campaign_cycle cy ON cy.id = w.cycleid JOIN distributor dd ON dd.id = w.distributor JOIN v_place p ON p.localitycode = dd.localitycode ORDER BY d.date, 1;

CREATE OR REPLACE TABLE fact_procedure_finding AS
SELECT w.distributor || '-' || w.cycleid || '/' || w."check" AS id, 'ng.state' AS tenantid, w."check" AS procedure_check, w.level, w.reason, w.records, w.distributor, w.spot_lat AS latitude, w.spot_lon AS longitude, cy.name AS cycle, dd.team, p.*
FROM p_finding w JOIN campaign_cycle cy ON cy.id = w.cycleid JOIN distributor dd ON dd.id = w.distributor JOIN v_place p ON p.localitycode = dd.localitycode ORDER BY 1;

-- How much of a facility's work is worth checking: per cycle, and for the whole campaign (the same on each of its cycles). A facility
-- has few rounds in a cycle, about eight, so these are bands to look at first, never a score.
CREATE OR REPLACE TABLE fact_facility_cycle AS
WITH c AS (SELECT facility, cycleid, campaignid, count(*) AS n, count(*) FILTER (level_number >= 2) AS k FROM fact_procedure_worker GROUP BY ALL),
s AS (SELECT facility, cycleid, k * 1.0 / n AS check_share FROM c),
-- Joined by campaign, not by cycle: a facility with no rounds in one cycle still has its share for the whole campaign.
w AS (SELECT facility, campaignid, sum(k) * 1.0 / sum(n) AS check_share_campaign FROM c GROUP BY ALL)
SELECT f.*, s.check_share, CASE WHEN s.check_share IS NULL THEN 'Not checked' WHEN s.check_share = 0 THEN 'None' WHEN s.check_share < 0.2 THEN 'Under 20%' WHEN s.check_share < 0.5 THEN '20% to under 50%' ELSE '50% or more' END AS check_share_band,
  w.check_share_campaign, CASE WHEN w.check_share_campaign IS NULL THEN 'Not checked' WHEN w.check_share_campaign = 0 THEN 'None' WHEN w.check_share_campaign < 0.2 THEN 'Under 20%' WHEN w.check_share_campaign < 0.5 THEN '20% to under 50%' ELSE '50% or more' END AS check_share_band_campaign
FROM fact_facility_cycle f LEFT JOIN s ON s.facility = f.facility AND s.cycleid = f.cycleid LEFT JOIN w ON w.facility = f.facility AND w.campaignid = f.campaignid ORDER BY f.id;
