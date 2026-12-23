-- AZT supervisor dashboard: one row per team (community distributor) per day of its round.
-- Team's health facility = where it recorded most of its work in the round. Every team active in a round gets a
-- row for every day of that round (all 0 when it sent nothing), so "no treatments" can be flagged.
-- Target (user, 2026-12-22: project targets): the health facility project's INDIVIDUAL target (children
-- 1-59 months, same for each round) / the facility's teams in the round = team target for the round;
-- daily_target = team target / 4 on days 1-4 (project duration 4 days), 0 on mop-up days (results counted).
-- Missed child = visited or referred without treatment (status VISITED / BENEFICIARY_REFERRED); counted on the
-- day the child was first missed in the round; "not reached" = no treatment of that child later in the round.
-- Stock = the distributor's own stock forms: received from the facility (issued) and sent back (returned).
WITH
    days AS (SELECT * FROM analytics.su_azt_days),
    teams AS (
        SELECT cycle_no, team, argMax(hf_code, n) AS hf_code
        FROM (SELECT cycle_no, team, hf_code, count() AS n FROM analytics.su_azt_task GROUP BY cycle_no, team, hf_code)
        GROUP BY cycle_no, team
    ),
    hf_teams AS (SELECT cycle_no, hf_code, count() AS n_teams FROM teams GROUP BY cycle_no, hf_code),
    hf_target AS (
        SELECT boundary_code AS hf_code, max(overall_target) AS target
        FROM analytics.project_entity FINAL
        WHERE project_name = 'AZT' AND target_type = 'INDIVIDUAL' AND boundary_code = level_five_code
        GROUP BY hf_code
    ),
    ind AS (
        SELECT cycle_no, individual_id,
               minIf(campaign_day, status != 'ADMINISTRATION_SUCCESS') AS miss_day,
               minIf(campaign_day, status = 'ADMINISTRATION_SUCCESS') AS treat_day
        FROM analytics.su_azt_task
        WHERE individual_id != ''
        GROUP BY cycle_no, individual_id
    ),
    work AS (
        SELECT t.cycle_no AS cycle_no, t.team AS team, t.campaign_day AS campaign_day,
               uniqExactIf(t.individual_id, t.status = 'ADMINISTRATION_SUCCESS') AS treated,
               uniqExactIf(t.individual_id, t.status = 'VISITED') AS not_treated,
               uniqExactIf(t.individual_id, t.status = 'BENEFICIARY_REFERRED') AS referred,
               uniqExactIf(t.individual_id, t.status = 'ADMINISTRATION_SUCCESS' AND i.miss_day > 0
                                            AND i.miss_day < t.campaign_day) AS revisit_treated,
               uniqExactIf(t.individual_id, t.status != 'ADMINISTRATION_SUCCESS' AND i.miss_day = t.campaign_day
                                            AND (i.treat_day = 0 OR i.treat_day >= i.miss_day)) AS missed,
               uniqExactIf(t.individual_id, t.status != 'ADMINISTRATION_SUCCESS' AND i.miss_day = t.campaign_day
                                            AND i.treat_day = 0) AS missed_not_reached,
               sumIf(t.quantity, t.status = 'ADMINISTRATION_SUCCESS') AS quantity_given,
               minIf(toHour(t.recorded_at) * 60 + toMinute(t.recorded_at), t.status = 'ADMINISTRATION_SUCCESS') AS first_min,
               maxIf(toHour(t.recorded_at) * 60 + toMinute(t.recorded_at), t.status = 'ADMINISTRATION_SUCCESS') AS last_min,
               count() AS records,
               countIf(toHour(t.synced_at) < 17) AS records_before_17h,
               max(toHour(t.synced_at)) AS last_sync_hour
        FROM analytics.su_azt_task AS t
        LEFT JOIN ind AS i ON i.cycle_no = t.cycle_no AND i.individual_id = t.individual_id
        GROUP BY cycle_no, team, campaign_day
    ),
    fast AS (
        SELECT cycle_no, team, campaign_day, countIf(n >= 4) AS fast_minutes
        FROM (SELECT cycle_no, team, campaign_day, toStartOfMinute(recorded_at) AS m, count() AS n
              FROM analytics.su_azt_task WHERE status = 'ADMINISTRATION_SUCCESS'
              GROUP BY cycle_no, team, campaign_day, m)
        GROUP BY cycle_no, team, campaign_day
    ),
    stock AS (
        SELECT d.cycle_no AS cycle_no, concat('Team ', left(s.created_by, 8)) AS team, d.campaign_day AS campaign_day,
               sumIf(s.physical_count, s.event_type = 'RECEIVED') AS stock_issued,
               sumIf(s.physical_count, s.event_type = 'DISPATCHED') AS stock_returned
        FROM analytics.stock_entity AS s FINAL
        INNER JOIN days AS d
            ON d.event_date = toDate32(toTimeZone(fromUnixTimestamp64Milli(s.created_time), 'Asia/Kolkata'))
        WHERE s.project_name = 'AZT' AND s.facility_type = 'STAFF' AND s.user_name != ''
        GROUP BY cycle_no, team, campaign_day
    ),
    names AS (SELECT code, name FROM analytics.su_azt_names)
SELECT d.round_label AS round_label, d.cycle_no AS cycle_no, d.day_label AS day_label, d.campaign_day AS campaign_day,
       d.event_date AS event_date, d.is_target_day AS is_target_day,
       ifNull(nullIf(ns.name, ''), p.state_code) AS state, ifNull(nullIf(nl.name, ''), p.lga_code) AS lga,
       ifNull(nullIf(nw.name, ''), p.ward_code) AS ward, ifNull(nullIf(nh.name, ''), tm.hf_code) AS health_facility,
       tm.hf_code AS hf_code, tm.team AS team,
       ifNull(ht.target, 0) / greatest(ifNull(hn.n_teams, 1), 1) AS team_target,
       if(d.is_target_day = 1, team_target / 4, 0) AS daily_target,
       w.treated AS treated, w.not_treated AS not_treated, w.referred AS referred,
       w.revisit_treated AS revisit_treated, w.missed AS missed, w.missed_not_reached AS missed_not_reached,
       w.quantity_given AS quantity_given,
       if(w.treated > 0, toNullable(toInt32(w.first_min)), NULL) AS first_minute,
       if(w.treated > 0, toNullable(toInt32(w.last_min)), NULL) AS last_minute,
       w.records AS records, w.records_before_17h AS records_before_17h,
       if(w.records > 0, toNullable(toInt32(w.last_sync_hour)), NULL) AS last_sync_hour,
       f.fast_minutes AS fast_minutes, s.stock_issued AS stock_issued, s.stock_returned AS stock_returned,
       sum(w.treated) OVER r AS treated_to_date,
       sum(w.missed) OVER r AS missed_to_date,
       sum(w.missed_not_reached) OVER r AS missed_not_reached_to_date,
       sum(s.stock_issued) OVER r AS stock_issued_to_date,
       sum(s.stock_returned) OVER r AS stock_returned_to_date,
       d.campaign_number AS campaign_number
FROM teams AS tm
INNER JOIN days AS d ON d.cycle_no = tm.cycle_no
LEFT JOIN hf_teams AS hn ON hn.cycle_no = tm.cycle_no AND hn.hf_code = tm.hf_code
LEFT JOIN hf_target AS ht ON ht.hf_code = tm.hf_code
LEFT JOIN work AS w ON w.cycle_no = tm.cycle_no AND w.team = tm.team AND w.campaign_day = d.campaign_day
LEFT JOIN fast AS f ON f.cycle_no = tm.cycle_no AND f.team = tm.team AND f.campaign_day = d.campaign_day
LEFT JOIN stock AS s ON s.cycle_no = tm.cycle_no AND s.team = tm.team AND s.campaign_day = d.campaign_day
LEFT JOIN (SELECT code, state_code, lga_code, ward_code FROM analytics.su_azt_names) AS p ON p.code = tm.hf_code
LEFT JOIN names AS ns ON ns.code = p.state_code
LEFT JOIN names AS nl ON nl.code = p.lga_code
LEFT JOIN names AS nw ON nw.code = p.ward_code
LEFT JOIN names AS nh ON nh.code = tm.hf_code
WINDOW r AS (PARTITION BY tm.cycle_no, tm.team ORDER BY d.campaign_day ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)
SETTINGS join_use_nulls = 0
