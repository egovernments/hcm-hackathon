-- Children each community reached in one earlier round: the only per-community expectation, since community targets are facility totals.
SELECT area, uniqExactIf(child, st IN {{given}}) AS given FROM ({{tasks}}) WHERE area != '' GROUP BY area
