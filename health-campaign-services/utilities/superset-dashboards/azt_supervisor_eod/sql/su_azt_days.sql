-- AZT supervisor dashboard: campaign rounds and days.
-- The dashboard shows a fixed set of 15 days: the 5 days with the most treatments in each of the three rounds
-- (Feb 2025, Sep 2025, Feb 2026), chosen on 24 Dec 2026. Every other day is left out of every chart.
-- campaign_day = day number inside the round. Days 1-4 carry the daily target (project duration = 4 days);
-- day 5 is mop-up: results counted, no target.
-- campaign_number: synthetic campaign number for the AZT data (the HCM records carry none); the other su_azt_* tables take it from here.
SELECT toUInt8(cycle_no) AS cycle_no,
       toUInt8(campaign_day) AS campaign_day,
       event_date,
       concat('Round ', toString(cycle_no), ' · ', formatDateTime(round_start, '%b %Y')) AS round_label,
       concat('R', toString(cycle_no), ' · Day ', leftPad(toString(campaign_day), 2, '0'), ' · ',
              formatDateTime(event_date, '%d %b %Y')) AS day_label,
       toUInt8(campaign_day <= 4) AS is_target_day,
       'CMP-2026-02-12-999001' AS campaign_number
FROM (
    SELECT cycle_no, event_date,
           row_number() OVER (PARTITION BY cycle_no ORDER BY event_date) AS campaign_day,
           min(event_date) OVER (PARTITION BY cycle_no) AS round_start
    FROM (
        SELECT toUInt8(r.1) AS cycle_no, toDate32(r.2) AS event_date
        FROM (SELECT arrayJoin([
            (1, '2025-02-15'), (1, '2025-02-16'), (1, '2025-02-17'), (1, '2025-02-18'), (1, '2025-02-19'),
            (2, '2025-09-05'), (2, '2025-09-06'), (2, '2025-09-07'), (2, '2025-09-08'), (2, '2025-09-09'),
            (3, '2026-02-12'), (3, '2026-02-13'), (3, '2026-02-14'), (3, '2026-02-15'), (3, '2026-02-16')]) AS r)
    )
)
