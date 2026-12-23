-- AZT supervisor dashboard: one row per AZT task on a campaign day (silver project_task_entity, deduplicated
-- with FINAL), with round / day, the boundary path and local times. Base for the other su_azt_* tables.
-- Team = the community distributor's app login (user_name). Sandbox logins are anonymised hashes, so the team is shown
-- as 'Team ' + the first 8 characters of the distributor's user id, the same name the supervisor next-best-action job uses. Times are India Standard Time (Asia/Kolkata, UTC+5:30).
-- status: ADMINISTRATION_SUCCESS = treated; VISITED = visited, not treated; BENEFICIARY_REFERRED = referred.
SELECT t.id AS task_id,
       t.individual_id AS individual_id,
       concat('Team ', left(t.created_by, 8)) AS team,
       t.status AS status,
       t.level_two_code AS state_code,
       t.level_three_code AS lga_code,
       t.level_four_code AS ward_code,
       t.level_five_code AS hf_code,
       t.level_six_code AS community_code,
       toTimeZone(fromUnixTimestamp64Milli(t.created_time), 'Asia/Kolkata') AS recorded_at,
       toTimeZone(t.synced_time_stamp, 'Asia/Kolkata') AS synced_at,
       t.latitude AS latitude,
       t.longitude AS longitude,
       t.location_accuracy AS location_accuracy,
       t.quantity AS quantity,
       d.cycle_no AS cycle_no,
       d.campaign_day AS campaign_day,
       d.event_date AS event_date,
       d.campaign_number AS campaign_number
FROM analytics.project_task_entity AS t FINAL
INNER JOIN analytics.su_azt_days AS d ON d.event_date = t.task_dates
WHERE t.project_name = 'AZT' AND t.user_name != '' AND t.level_five_code != ''
