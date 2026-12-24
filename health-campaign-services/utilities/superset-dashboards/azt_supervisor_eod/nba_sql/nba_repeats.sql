-- Repeated recommendations: per team, health facility and rule, on how many campaign days the supervisor
-- next-best-action job gave the same recommendation (current cards of nba.recommendation, copied by DAG
-- nba_to_bronze), counted up to one as-of day per round: the latest day picked in the Campaign day filter, or the
-- round's last day when none is picked (so Day 1 counts only day 1). The as-of day column is not called day_label,
-- so the filter does not also add day_label IN (...), which would repeat every row per picked day. A card naming several teams counts for each of them; cards without a team are left out.
SELECT r.team AS team, r.facility AS hf_code, f.health_facility AS health_facility, f.lga AS lga, f.ward AS ward, f.state AS state,
       a.round_label AS round_label, a.day_label AS as_of_day_label, a.campaign_day AS as_of_day,
       r.rule_id AS rule_id,
       r.rule_id AS rule,
       transform(r.rule_id, (SELECT groupArray(rule_id) FROM (SELECT JSONExtractString(j, 'ruleId') AS rule_id,
              arrayFold((acc, kv) -> replaceAll(acc, concat('{', kv.1, '}'), trim(BOTH '"' FROM kv.2)),
                        JSONExtractKeysAndValuesRaw(j, 'params'),
                        replaceAll(JSONExtractString(j, 'title'), '{threshold}', trim(BOTH '"' FROM JSONExtractRaw(j, 'condition', 'threshold')))) AS rule_name,
              concat(upper(substring(JSONExtractString(j, 'severity'), 1, 1)), lower(substring(JSONExtractString(j, 'severity'), 2))) AS severity,
              JSONExtractBool(j, 'isActive') AS is_active
       FROM (SELECT arrayJoin(JSONExtractArrayRaw(ifNull((SELECT argMax(rules, finished_at) FROM dailydozen_workspace.stg_nba_run
                                                   WHERE campaign_number = 'CMP-2026-02-12-999001' AND status = 'success'), ''), 'rules')) AS j))),
                 (SELECT groupArray(rule_name) FROM (SELECT JSONExtractString(j, 'ruleId') AS rule_id,
              arrayFold((acc, kv) -> replaceAll(acc, concat('{', kv.1, '}'), trim(BOTH '"' FROM kv.2)),
                        JSONExtractKeysAndValuesRaw(j, 'params'),
                        replaceAll(JSONExtractString(j, 'title'), '{threshold}', trim(BOTH '"' FROM JSONExtractRaw(j, 'condition', 'threshold')))) AS rule_name,
              concat(upper(substring(JSONExtractString(j, 'severity'), 1, 1)), lower(substring(JSONExtractString(j, 'severity'), 2))) AS severity,
              JSONExtractBool(j, 'isActive') AS is_active
       FROM (SELECT arrayJoin(JSONExtractArrayRaw(ifNull((SELECT argMax(rules, finished_at) FROM dailydozen_workspace.stg_nba_run
                                                   WHERE campaign_number = 'CMP-2026-02-12-999001' AND status = 'success'), ''), 'rules')) AS j))), r.rule_id) AS rule_name,
       concat(upper(substring(argMax(r.severity, r.day), 1, 1)), lower(substring(argMax(r.severity, r.day), 2))) AS severity,
       uniqExact(r.day) AS times_suggested, times_suggested - 1 AS times_before_latest,
       min(r.day) AS first_suggested, max(r.day) AS last_suggested,
       argMax(r.issue, r.day) AS latest_issue
FROM (SELECT arrayJoin(splitByString(', ', team_names)) AS team, facility, rule_id, severity, day, issue
      FROM dailydozen_workspace.stg_nba_recommendation
      WHERE campaign_type = 'AZT' AND campaign_number = 'CMP-2026-02-12-999001' AND is_current AND team_names != '') AS r
INNER JOIN dailydozen_workspace.su_azt_days AS d ON d.event_date = r.day
INNER JOIN dailydozen_workspace.su_azt_days AS a ON a.cycle_no = d.cycle_no
LEFT JOIN (SELECT hf_code, any(health_facility) AS health_facility, any(lga) AS lga, any(ward) AS ward, any(state) AS state
           FROM dailydozen_workspace.su_azt_team_day GROUP BY hf_code) AS f ON f.hf_code = r.facility
WHERE d.campaign_day <= a.campaign_day AND d.cycle_no = 3
  AND (a.cycle_no, a.campaign_day) IN (SELECT cycle_no, max(campaign_day) FROM dailydozen_workspace.su_azt_days
{% if filter_values('day_label') %}      WHERE day_label IN {{ filter_values('day_label')|where_in }}
{% endif %}      GROUP BY cycle_no)
GROUP BY team, hf_code, health_facility, lga, ward, state, round_label, as_of_day_label, as_of_day, rule_id
