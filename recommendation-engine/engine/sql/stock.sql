WITH s AS (SELECT id, any(project_id) AS project_id, any(product_name) AS product, any(event_type) AS ev, any(physical_count) AS q,
    arrayMap(x -> (JSONExtractString(x,'key'), toFloat64OrZero(JSONExtractString(x,'value'))), JSONExtractArrayRaw(any(additional_fields),'fields')) AS f
  FROM stock_entity WHERE tenant_id = {{tenant}} {{campaign}} AND task_dates = {{day}} {{asof}} GROUP BY id)
SELECT project_id, product, sum(q) AS moved,
       sum(arraySum(arrayMap(x -> x.2, arrayFilter(x -> x.1 = 'wastedBlistersReturned', f)))) AS wasted,
       sumIf(greatest(arraySum(arrayMap(x -> x.2, arrayFilter(x -> x.1 = 'quantitySent', f)))
         - arraySum(arrayMap(x -> x.2, arrayFilter(x -> x.1 = 'quantityReceived', f))), 0), ev = 'RECEIVED') AS short
FROM s GROUP BY project_id, product
