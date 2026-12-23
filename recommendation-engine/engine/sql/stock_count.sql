SELECT project_id, facility_id AS store, any(product_name) AS product,
       argMax(physical_count, last_modified_time) AS counted, argMax(calculated_count, last_modified_time) AS expected
FROM stock_reconciliation_entity WHERE tenant_id = {{tenant}} {{campaign}} AND task_dates = {{day}} AND is_deleted = false {{asof}}
GROUP BY project_id, store, product_variant_id
