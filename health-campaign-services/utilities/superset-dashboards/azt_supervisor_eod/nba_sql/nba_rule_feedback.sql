-- Rule feedback (campaign manager only): every rule of campaign CMP-2026-02-12-999001 as the supervisor next-best-action job last used
-- it (latest successful run in nba.run, copied by nba_to_bronze as stg_nba_run; thresholds filled into the titles), how
-- many current cards (recommendations shown to supervisors) it made, and how often supervisors approved (ACCEPTED) or
-- disapproved (REJECTED) them, with the latest time of each. A rule that never fired shows 0. A rule changed in MDMS
-- shows here after the job's next run.
SELECT k.rule_id AS rule, k.rule_name AS rule_name, k.severity AS severity, k.rule_id AS rule_order,
       coalesce(c.cards, 0) AS cards,
       coalesce(x.approved, 0) AS approved_times, coalesce(x.disapproved, 0) AS disapproved_times,
       x.last_approved AS last_approved, x.last_disapproved AS last_disapproved
FROM (SELECT JSONExtractString(j, 'ruleId') AS rule_id,
              arrayFold((acc, kv) -> replaceAll(acc, concat('{', kv.1, '}'), trim(BOTH '"' FROM kv.2)),
                        JSONExtractKeysAndValuesRaw(j, 'params'),
                        replaceAll(JSONExtractString(j, 'title'), '{threshold}', trim(BOTH '"' FROM JSONExtractRaw(j, 'condition', 'threshold')))) AS rule_name,
              concat(upper(substring(JSONExtractString(j, 'severity'), 1, 1)), lower(substring(JSONExtractString(j, 'severity'), 2))) AS severity,
              JSONExtractBool(j, 'isActive') AS is_active
       FROM (SELECT arrayJoin(JSONExtractArrayRaw(ifNull((SELECT argMax(rules, finished_at) FROM dailydozen_workspace.stg_nba_run
                                                   WHERE campaign_number = 'CMP-2026-02-12-999001' AND status = 'success'), ''), 'rules')) AS j)) AS k
LEFT JOIN (SELECT rule_id, toNullable(countIf(is_current)) AS cards
           FROM dailydozen_workspace.stg_nba_recommendation WHERE campaign_type = 'AZT' AND campaign_number = 'CMP-2026-02-12-999001' GROUP BY rule_id) AS c
    ON c.rule_id = k.rule_id
LEFT JOIN (SELECT r.rule_id AS rule_id,
                  toNullable(countIf(d.decision = 'ACCEPTED')) AS approved, toNullable(countIf(d.decision = 'REJECTED')) AS disapproved,
                  maxIf(toNullable(d.decided_at), d.decision = 'ACCEPTED') AS last_approved,
                  maxIf(toNullable(d.decided_at), d.decision = 'REJECTED') AS last_disapproved
           FROM dailydozen_workspace.stg_nba_decision AS d
           INNER JOIN dailydozen_workspace.stg_nba_recommendation AS r ON r.recommendation_id = d.recommendation_id
           WHERE r.campaign_type = 'AZT' AND r.campaign_number = 'CMP-2026-02-12-999001'
           GROUP BY r.rule_id) AS x ON x.rule_id = k.rule_id
SETTINGS join_use_nulls = 1
