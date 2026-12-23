-- Children registered in this round and not given a dose yet, per community. Referred and ineligible children are left out.
-- The age limit matters: household heads are registered too, and without it about 8 of 10 "missed children" are adults.
WITH t AS ({{tasks}}),
done AS (SELECT DISTINCT child FROM t WHERE st IN {{given}} OR st IN {{excluded}}),
b AS (SELECT client_reference_id AS child, any(beneficiary_client_reference_id) AS person, any(project_id) AS project_id FROM project_beneficiary_entity
      WHERE tenant_id = {{tenant}} {{campaign}} AND is_deleted = false
        AND toDate(toDateTime(intDiv(date_of_registration, 1000), {{tz}})) BETWEEN {{start}} AND {{registered_until}} {{asof}}
      GROUP BY child),
h AS (SELECT individual_client_reference_id AS person, argMax(date_of_birth, last_modified_time) AS born, argMax(boundary_code, last_modified_time) AS area
      FROM household_member_entity WHERE tenant_id = {{tenant}} AND individual_client_reference_id IN (SELECT person FROM b) {{asof}}
      GROUP BY person)
SELECT b.project_id AS project_id, h.area AS area, count() AS registered, countIf(b.child NOT IN done) AS missed
FROM b INNER JOIN h ON h.person = b.person
WHERE dateDiff('month', toDate32('1970-01-01') + toInt32(intDiv(h.born, 86400000)), toDate32({{day}})) BETWEEN {{age_min}} AND {{age_max}}
GROUP BY project_id, area
