WITH t AS ({{tasks}})
SELECT project_id, area, uniqExactIf(child, st IN {{given}}) AS given, count() AS visits,
       countIf(st IN {{not_given}} AND reason NOT IN {{not_refusal}}) AS refused
FROM t GROUP BY project_id, area
