-- Actions for tonight's review meeting: the supervisor next-best-action job's current cards (AZT), copied from
-- Postgres nba.recommendation by DAG nba_to_bronze, with area names and round/day labels of the su_azt_* tables.
-- team_names is the one team of a card, as plain text; empty when the card is about a place. The column is called
-- Cards without a team are left out. One row per card; a card naming several teams lists them all ("TM-a, TM-b"), and the Team filter keeps a card
-- when any of its teams is picked.
-- teams, not team, so Superset does not also apply team = <value>.
-- Area codes in detail and locality (the job writes codes when its campaign file has no area names) are shown as
-- their names from su_azt_names; longer codes are replaced first, so a community code is not cut by its facility's code.
WITH (SELECT CAST((groupArray(code), groupArray(name)), 'Map(String, String)')
      FROM dailydozen_workspace.su_azt_names WHERE name != '') AS nm
SELECT r.campaign_number AS campaign_number, r.day AS day, r.facility AS hf_code,
       f.health_facility AS health_facility, f.lga AS lga, f.ward AS ward, f.state AS state,
       d.cycle_no AS cycle_no, d.round_label AS round_label, d.day_label AS day_label,
       indexOf(['critical', 'high', 'medium', 'low'], r.severity) AS severity_order,
       multiIf(r.severity = 'critical', '<span style="display:inline-block;font-size:12px;font-weight:600;border-radius:4px;padding:1px 8px;background:#EFA1AA;color:#8A1C2B">Critical</span>',
               r.severity = 'high', '<span style="display:inline-block;font-size:12px;font-weight:600;border-radius:4px;padding:1px 8px;background:#FEC0A1;color:#8A3A10">High</span>',
               r.severity = 'medium', '<span style="display:inline-block;font-size:12px;font-weight:600;border-radius:4px;padding:1px 8px;background:#FDE380;color:#6B5300">Medium</span>',
               '<span style="display:inline-block;font-size:12px;font-weight:600;border-radius:4px;padding:1px 8px;background:#F0F0F0;color:#666666">Low</span>') AS severity,
       r.team_names AS teams,
       if(empty(r.area_names), f.health_facility, arrayStringConcat(arrayMap(x -> if(mapContains(nm, x), nm[x], x), r.area_names), ', ')) AS locality,
       r.issue AS issue, arrayFold((acc, x) -> replaceAll(acc, x, if(mapContains(nm, x), nm[x], x)),
                 arrayReverseSort(x -> length(x), arrayDistinct(extractAll(r.detail, 'IN_[A-Z]+[0-9_]*[0-9]'))), r.detail) AS detail, r.action AS action_for_tomorrow,
       if(r.days_in_a_row > 1, 'repeated', 'new') AS status, r.rank AS rank, r.days_in_a_row AS days_in_a_row
FROM dailydozen_workspace.stg_nba_recommendation AS r
INNER JOIN dailydozen_workspace.su_azt_days AS d ON d.event_date = r.day
LEFT JOIN (SELECT hf_code, any(health_facility) AS health_facility, any(lga) AS lga, any(ward) AS ward, any(state) AS state
           FROM dailydozen_workspace.su_azt_team_day GROUP BY hf_code) AS f ON f.hf_code = r.facility
WHERE r.campaign_type = 'AZT' AND r.campaign_number = 'CMP-2026-02-12-999001' AND r.is_current AND r.team_names != '' AND d.cycle_no = 3
{% if filter_values('team') %}  AND arrayExists(x -> x IN {{ filter_values('team')|where_in }}, splitByString(', ', r.team_names)){% endif %}
