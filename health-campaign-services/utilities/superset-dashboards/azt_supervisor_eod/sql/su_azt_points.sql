-- AZT supervisor dashboard: map points, one per task with GPS. point_type: Treated / Missed, treated later /
-- Visited, not treated / Referred, not treated (the last two: no treatment of the child later in the round).
-- map_layer groups them for the "Map layers" filter. recorded_at = record saved on the phone (IST).
WITH ind AS (
    SELECT cycle_no, individual_id, countIf(status = 'ADMINISTRATION_SUCCESS') AS n_treated
    FROM analytics.su_azt_task WHERE individual_id != '' GROUP BY cycle_no, individual_id
)
SELECT a.round_label AS round_label, a.cycle_no AS cycle_no, a.day_label AS day_label, a.campaign_day AS campaign_day,
       a.state AS state, a.lga AS lga, a.ward AS ward, a.health_facility AS health_facility, a.hf_code AS hf_code,
       t.team AS team, t.latitude AS latitude, t.longitude AS longitude,
       formatDateTime(t.recorded_at, '%d %b %H:%i') AS recorded_at,
       multiIf(t.status = 'ADMINISTRATION_SUCCESS', 'Treated',
               ifNull(i.n_treated, 0) > 0, 'Missed, treated later',
               t.status = 'BENEFICIARY_REFERRED', 'Referred, not treated',
               'Visited, not treated') AS point_type,
       if(t.status = 'ADMINISTRATION_SUCCESS', 'Visits', 'Missed children') AS map_layer,
       a.campaign_number AS campaign_number
FROM analytics.su_azt_task AS t
LEFT JOIN ind AS i ON i.cycle_no = t.cycle_no AND i.individual_id = t.individual_id
INNER JOIN analytics.su_azt_team_day AS a
    ON a.cycle_no = t.cycle_no AND a.campaign_day = t.campaign_day AND a.team = t.team
WHERE t.latitude != 0 AND t.longitude != 0
SETTINGS join_use_nulls = 0
