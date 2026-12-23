-- Repeated recommendations: per team, health facility and rule, on how many campaign days the supervisor
-- next-best-action job gave the same recommendation (current cards of nba.recommendation, copied by DAG
-- nba_to_bronze). A card naming several teams counts for each of them; cards without a team are left out.
SELECT r.team AS team, r.facility AS hf_code, f.health_facility AS health_facility, f.lga AS lga, f.ward AS ward, f.state AS state,
       r.rule_id AS rule_id,
       concat(upper(substring(r.rule_id, 1, 1)), lower(replace(substring(r.rule_id, 2), '_', ' '))) AS recommendation,
       uniqExact(r.day) AS times_suggested, times_suggested - 1 AS times_before_latest,
       min(r.day) AS first_suggested, max(r.day) AS last_suggested,
       argMax(r.issue, r.day) AS latest_issue
FROM (SELECT team, facility, rule_id, day, issue
      FROM dailydozen_workspace.stg_nba_recommendation ARRAY JOIN team_names AS team
      WHERE campaign_type = 'AZT' AND is_current) AS r
INNER JOIN dailydozen_workspace.su_azt_days AS d ON d.event_date = r.day
LEFT JOIN (SELECT hf_code, any(health_facility) AS health_facility, any(lga) AS lga, any(ward) AS ward, any(state) AS state
           FROM dailydozen_workspace.su_azt_team_day GROUP BY hf_code) AS f ON f.hf_code = r.facility
GROUP BY team, hf_code, health_facility, lga, ward, state, rule_id
