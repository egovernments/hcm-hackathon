-- AZT supervisor dashboard: coverage by community (boundary level 6) as of each day of the round.
-- One row per community, round and "as of" day (= what the day filter selects): treated up to that day,
-- missed children not reached, teams that worked there. Target = the community project's INDIVIDUAL target
-- (same for each round); the plan expects min(day, 4) / 4 of it by the end of the as-of day.
WITH
    daily AS (
        SELECT cycle_no, campaign_day, community_code, hf_code,
               uniqExactIf(individual_id, status = 'ADMINISTRATION_SUCCESS') AS treated,
               groupUniqArray(team) AS teams
        FROM analytics.su_azt_task
        WHERE community_code != ''
        GROUP BY cycle_no, campaign_day, community_code, hf_code
    ),
    missed AS (   -- children missed in the community and never treated in the round, by day first missed
        SELECT cycle_no, first_community AS community_code, miss_day AS campaign_day, count() AS missed_not_reached
        FROM (
            SELECT cycle_no, individual_id, argMin(community_code, campaign_day) AS first_community,
                   minIf(campaign_day, status != 'ADMINISTRATION_SUCCESS') AS miss_day,
                   countIf(status = 'ADMINISTRATION_SUCCESS') AS n_treated
            FROM analytics.su_azt_task
            WHERE individual_id != '' AND community_code != ''
            GROUP BY cycle_no, individual_id
        )
        WHERE miss_day > 0 AND n_treated = 0
        GROUP BY cycle_no, first_community, miss_day
    ),
    target AS (
        SELECT boundary_code AS community_code, max(overall_target) AS target
        FROM analytics.project_entity FINAL
        WHERE project_name = 'AZT' AND target_type = 'INDIVIDUAL' AND boundary_code = level_six_code
        GROUP BY community_code
    ),
    names AS (SELECT code, name FROM analytics.su_azt_names)
SELECT a.round_label AS round_label, a.cycle_no AS cycle_no, a.day_label AS day_label, a.campaign_day AS as_of_day,
       ifNull(nullIf(ns.name, ''), p.state_code) AS state, ifNull(nullIf(nl.name, ''), p.lga_code) AS lga,
       ifNull(nullIf(nw.name, ''), p.ward_code) AS ward, ifNull(nullIf(nh.name, ''), x.hf_code) AS health_facility,
       x.hf_code AS hf_code, x.community_code AS community_code,
       ifNull(nullIf(nc.name, ''), x.community_code) AS community,
       x.teams AS teams, ifNull(tg.target, 0) AS community_target,
       least(a.campaign_day, 4) / 4 AS plan_share,
       x.treated_to_date AS treated_to_date, x.missed_not_reached_to_date AS missed_not_reached_to_date,
       a.campaign_number AS campaign_number
FROM (
    SELECT dl.cycle_no AS cycle_no, ad.campaign_day AS as_of, dl.community_code AS community_code,
           any(dl.hf_code) AS hf_code,
           sum(dl.treated) AS treated_to_date,
           arrayStringConcat(arraySort(arrayDistinct(arrayFlatten(groupArray(dl.teams)))), ', ') AS teams,
           sum(ifNull(m.missed_not_reached, 0)) AS missed_not_reached_to_date
    FROM daily AS dl
    INNER JOIN (SELECT cycle_no, campaign_day FROM analytics.su_azt_days) AS ad
        ON ad.cycle_no = dl.cycle_no
    LEFT JOIN missed AS m
        ON m.cycle_no = dl.cycle_no AND m.community_code = dl.community_code AND m.campaign_day = dl.campaign_day
    WHERE dl.campaign_day <= ad.campaign_day
    GROUP BY cycle_no, as_of, community_code
) AS x
INNER JOIN analytics.su_azt_days AS a ON a.cycle_no = x.cycle_no AND a.campaign_day = x.as_of
LEFT JOIN target AS tg ON tg.community_code = x.community_code
LEFT JOIN (SELECT code, state_code, lga_code, ward_code FROM analytics.su_azt_names) AS p ON p.code = x.hf_code
LEFT JOIN names AS ns ON ns.code = p.state_code
LEFT JOIN names AS nl ON nl.code = p.lga_code
LEFT JOIN names AS nw ON nw.code = p.ward_code
LEFT JOIN names AS nh ON nh.code = x.hf_code
LEFT JOIN names AS nc ON nc.code = x.community_code
SETTINGS join_use_nulls = 0
