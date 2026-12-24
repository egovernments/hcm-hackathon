-- AZT supervisor dashboard: each team's route per day = its treatments in time order (path_json [[lon, lat], ...]).
-- A point is dropped as a GPS error only when it is more than 1.5 km from the team-day median AND its accuracy is
-- 20 m or worse (the Chad rule without its 200 m neighbour test, which needs too much memory here).
WITH
    p AS (
        SELECT cycle_no, campaign_day, team, recorded_at, longitude, latitude, location_accuracy
        FROM analytics.su_azt_task
        WHERE status = 'ADMINISTRATION_SUCCESS' AND latitude != 0 AND longitude != 0
    ),
    med AS (
        SELECT cycle_no, campaign_day, team, median(latitude) AS mlat, median(longitude) AS mlon
        FROM p GROUP BY cycle_no, campaign_day, team
    ),
    kept AS (
        SELECT p.cycle_no AS cycle_no, p.campaign_day AS campaign_day, p.team AS team, p.recorded_at AS recorded_at,
               p.longitude AS longitude, p.latitude AS latitude
        FROM p
        INNER JOIN med AS m ON m.cycle_no = p.cycle_no AND m.campaign_day = p.campaign_day AND m.team = p.team
        WHERE greatCircleDistance(m.mlon, m.mlat, p.longitude, p.latitude) <= 1500
           OR p.location_accuracy < 20
    )
SELECT a.round_label AS round_label, a.cycle_no AS cycle_no, a.day_label AS day_label, a.campaign_day AS campaign_day,
       a.state AS state, a.lga AS lga, a.ward AS ward, a.health_facility AS health_facility, a.hf_code AS hf_code,
       a.team AS team, r.path_json AS path_json, r.start_time AS start_time, r.end_time AS end_time, r.points AS points,
       r.mid_lat AS latitude, r.mid_lon AS longitude, a.campaign_number AS campaign_number
FROM (
    SELECT cycle_no, campaign_day, team,
           concat('[', arrayStringConcat(arrayMap(x -> concat('[', toString(tupleElement(x, 2)), ',', toString(tupleElement(x, 3)), ']'),
                                                  arraySort(x -> tupleElement(x, 1), groupArray((recorded_at, longitude, latitude)))), ','), ']') AS path_json,
           formatDateTime(min(recorded_at), '%H:%i') AS start_time, formatDateTime(max(recorded_at), '%H:%i') AS end_time,
           count() AS points, median(latitude) AS mid_lat, median(longitude) AS mid_lon
    FROM kept
    GROUP BY cycle_no, campaign_day, team
    HAVING points >= 2
) AS r
INNER JOIN analytics.su_azt_team_day AS a
    ON a.cycle_no = r.cycle_no AND a.campaign_day = r.campaign_day AND a.team = r.team
