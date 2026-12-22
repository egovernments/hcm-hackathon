WITH t AS ({{tasks}})
SELECT project_id, area, count() AS visits, uniqExactIf(child, st IN {{given}}) AS given,
       countIf(st IN {{not_given}} AND reason NOT IN {{not_refusal}}) AS refused,
       countIf(st IN {{not_given}} AND reason IN {{not_refusal}}) AS not_given_other,
       countIf(toHour(at) >= 21 OR toHour(at) < 5) AS night
FROM t WHERE d = {{day}} GROUP BY project_id, area
