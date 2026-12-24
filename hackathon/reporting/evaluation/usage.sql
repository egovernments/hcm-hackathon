-- How the service is used, as totals only: no report content, no user ids.
-- psql -v tenant=<tenant> -v context=<campaign id> -v days=7 -f evaluation/usage.sql

\echo Median time from asking for a report to its first share
SELECT count(*) AS shared_reports,
       percentile_cont(0.5) WITHIN GROUP (ORDER BY s.first_share - r.created_at) AS median_to_share
FROM report_run r
JOIN (SELECT run_id, min(created_at) AS first_share FROM report_share GROUP BY run_id) s ON s.run_id = r.id
WHERE r.trigger_type = 'USER' AND r.tenant_id = :'tenant' AND r.context_id = :'context'
  AND r.created_at >= now() - make_interval(days => :days);

\echo Median time from the last chat message before a report to its first share (an estimate: a report does not record its message)
SELECT count(*) AS shared_reports,
       percentile_cont(0.5) WITHIN GROUP (ORDER BY s.first_share - t.asked_at) AS median_chat_to_share
FROM report_run r
JOIN (SELECT run_id, min(created_at) AS first_share FROM report_share GROUP BY run_id) s ON s.run_id = r.id
JOIN LATERAL (
    SELECT max((turn.user_message->>'createdAt')::timestamptz) AS asked_at
    FROM chat_turn turn
    JOIN chat_session c ON c.id = turn.session_id
    WHERE c.tenant_id = r.tenant_id AND c.context_id = r.context_id AND c.owner_uuid = r.owner_uuid
      AND (turn.user_message->>'createdAt')::timestamptz BETWEEN r.created_at - interval '30 minutes' AND r.created_at
) t ON t.asked_at IS NOT NULL
WHERE r.trigger_type = 'USER' AND r.tenant_id = :'tenant' AND r.context_id = :'context'
  AND r.created_at >= now() - make_interval(days => :days);

\echo People and reports by role
SELECT role_code, count(DISTINCT owner_uuid) AS people, count(*) AS reports,
       count(*) FILTER (WHERE status = 'COMPLETED') AS completed
FROM report_run
WHERE trigger_type = 'USER' AND tenant_id = :'tenant' AND context_id = :'context'
  AND created_at >= now() - make_interval(days => :days)
GROUP BY role_code
ORDER BY people DESC, role_code;
