-- When each team of this round last reached the server. A team that has not synced today may have records of many days still on the phone.
WITH t AS ({{tasks}})
SELECT worker, topK(1)(project_id)[1] AS project_id, toString(toDate(max(synced))) AS last_sync FROM t GROUP BY worker
