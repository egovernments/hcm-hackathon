-- Rule feedback (campaign manager only): per rule of the supervisor next-best-action job, how many current cards it
-- made and how often supervisors approved (ACCEPTED) or disapproved (REJECTED) it, with the latest time of each.
-- nba.recommendation and nba.decision, copied by DAG nba_to_bronze; a decision is linked to its card's rule.
SELECT c.rule_id AS rule_id,
       concat(upper(substring(c.rule_id, 1, 1)), lower(replace(substring(c.rule_id, 2), '_', ' '))) AS rule,
       c.cards AS cards,
       coalesce(x.approved, 0) AS approved_times, coalesce(x.disapproved, 0) AS disapproved_times,
       x.last_approved AS last_approved, x.last_disapproved AS last_disapproved
FROM (SELECT rule_id, countIf(is_current) AS cards
      FROM dailydozen_workspace.stg_nba_recommendation WHERE campaign_type = 'AZT' GROUP BY rule_id) AS c
LEFT JOIN (SELECT r.rule_id AS rule_id,
                  toNullable(countIf(d.decision = 'ACCEPTED')) AS approved, toNullable(countIf(d.decision = 'REJECTED')) AS disapproved,
                  maxIf(toNullable(d.decided_at), d.decision = 'ACCEPTED') AS last_approved,
                  maxIf(toNullable(d.decided_at), d.decision = 'REJECTED') AS last_disapproved
           FROM dailydozen_workspace.stg_nba_decision AS d
           INNER JOIN dailydozen_workspace.stg_nba_recommendation AS r ON r.recommendation_id = d.recommendation_id
           WHERE r.campaign_type = 'AZT'
           GROUP BY r.rule_id) AS x ON x.rule_id = c.rule_id
