-- AZT supervisor dashboard: records reaching the server per team, campaign day and hour (India Standard Time).
-- Team area columns are taken from su_azt_team_day (the team's health facility in the round).
SELECT a.round_label AS round_label, a.cycle_no AS cycle_no, a.day_label AS day_label, a.campaign_day AS campaign_day,
       a.state AS state, a.lga AS lga, a.ward AS ward, a.health_facility AS health_facility, a.hf_code AS hf_code,
       a.team AS team, h.hour AS hour, h.records AS records, a.campaign_number AS campaign_number
FROM (
    SELECT cycle_no, campaign_day, team, concat(leftPad(toString(toHour(synced_at)), 2, '0'), 'h') AS hour, count() AS records
    FROM analytics.su_azt_task
    GROUP BY cycle_no, campaign_day, team, hour
) AS h
INNER JOIN analytics.su_azt_team_day AS a
    ON a.cycle_no = h.cycle_no AND a.campaign_day = h.campaign_day AND a.team = h.team
