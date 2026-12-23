-- Today's workers, and the ones who worked yesterday but have no record today (visits = 0).
-- outside: only where a community's code starts with its facility's code. Codes without levels (the SMC records of kb) do not tell where a community belongs.
WITH t AS ({{tasks}}),
m AS (SELECT worker, count() AS burst_minutes, max(c) AS max_in_minute, sum(c) AS burst_records FROM
        (SELECT worker, toStartOfMinute(at) AS mi, count() AS c FROM t WHERE d = {{day}} GROUP BY worker, mi HAVING c >= {{burst}})
      GROUP BY worker),
p AS ({{projects}})
SELECT t.worker AS worker, topK(1)(t.project_id)[1] AS project_id, countIf(t.d = {{day}}) AS visits,
       if(visits > 0, topKIf(1)(t.area, t.area != '' AND t.d = {{day}}), topKIf(1)(t.area, t.area != ''))[1] AS area,
       uniqExactIf(t.child, t.d = {{day}} AND t.st IN {{given}}) AS given,
       uniqExactIf(t.child, t.d < {{day}} AND t.st IN {{given}}) AS given_before,
       if(given > 0, formatDateTime(minIf(t.at, t.d = {{day}} AND t.st IN {{given}}), '%H:%i'), '') AS first_given,
       any(m.burst_minutes) AS burst_minutes, any(m.max_in_minute) AS max_in_minute, any(m.burst_records) AS burst_records,
       countIf(t.d = {{day}} AND t.area != '' AND position(p.facility, '_') > 0 AND NOT startsWith(t.area, p.facility)) AS outside,
       if(visits > 0, round(quantileExactIf(0.5)(dateDiff('second', t.at, t.synced), t.d = {{day}}) / 3600, 1), 0) AS lag_hours,
       countIf(t.d = {{day}} AND dateDiff('second', t.at, t.synced) > 86400) AS late_24h
FROM t LEFT JOIN m ON m.worker = t.worker LEFT JOIN p ON p.project_id = t.project_id
WHERE t.d >= toDate({{day}}) - 1 GROUP BY t.worker
