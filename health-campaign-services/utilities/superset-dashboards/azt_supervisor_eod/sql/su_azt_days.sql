-- AZT supervisor dashboard: campaign rounds and days.
-- A day belongs to the campaign when at least 1,000 treatments were recorded on it (drops test days and
-- stray late syncs). A gap of more than 30 days starts a new round (round 1 Feb 2025, 2 Sep 2025, 3 Feb 2026).
-- campaign_day = day number inside the round. Days 1-4 carry the daily target (project duration = 4 days);
-- later days are mop-up: results counted, no target.
SELECT toUInt8(cycle_no) AS cycle_no,
       toUInt8(campaign_day) AS campaign_day,
       event_date,
       concat('Round ', toString(cycle_no), ' · ', formatDateTime(round_start, '%b %Y')) AS round_label,
       concat('R', toString(cycle_no), ' · Day ', leftPad(toString(campaign_day), 2, '0'), ' · ',
              formatDateTime(event_date, '%d %b %Y')) AS day_label,
       toUInt8(campaign_day <= 4) AS is_target_day
FROM (
    SELECT cycle_no, event_date,
           row_number() OVER (PARTITION BY cycle_no ORDER BY event_date) AS campaign_day,
           min(event_date) OVER (PARTITION BY cycle_no) AS round_start
    FROM (
        SELECT event_date,
               sum(new_round) OVER (ORDER BY event_date ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS cycle_no
        FROM (
            SELECT event_date,
                   if(dateDiff('day', lagInFrame(event_date, 1, toDate32('1970-01-01'))
                          OVER (ORDER BY event_date ROWS BETWEEN 1 PRECEDING AND CURRENT ROW), event_date) > 30, 1, 0) AS new_round
            FROM (
                SELECT task_dates AS event_date, count() AS tasks
                FROM analytics.project_task_entity
                WHERE project_name = 'AZT' AND status = 'ADMINISTRATION_SUCCESS'
                GROUP BY event_date
                HAVING tasks >= 1000
            )
        )
    )
)
