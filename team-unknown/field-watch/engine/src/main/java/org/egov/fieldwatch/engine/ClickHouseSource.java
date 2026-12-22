package org.egov.fieldwatch.engine;

import java.io.IOException;
import java.time.Instant;
import java.util.List;
import org.egov.fieldwatch.checks.Delivery;
import org.springframework.stereotype.Component;

/** Reads the deliveries of one campaign day. */
@Component
public class ClickHouseSource {
    // Several rows exist per dose, so keep successful ones and count each beneficiary once per worker.
    private static final String SQL = """
            SELECT %s AS worker, %s AS area, created_time, synced_time
            FROM analytics.project_task_entity FINAL
            WHERE %s AND task_dates = {day:Date}
              AND administration_status = 'ADMINISTRATION_SUCCESS' AND created_by != ''
              AND created_time > 0 AND synced_time >= created_time
            ORDER BY created_time
            LIMIT 1 BY created_by, project_beneficiary_client_reference_id
            FORMAT TSV""";

    private final ClickHouseClient clickhouse;

    ClickHouseSource(ClickHouseClient clickhouse) {
        this.clickhouse = clickhouse;
    }

    public List<Delivery> loadDay() throws IOException, InterruptedException {
        String sql = SQL.formatted(clickhouse.hashed("created_by", "W"), clickhouse.areaPath(), ClickHouseClient.THIS_CAMPAIGN);
        return clickhouse.query(sql, c -> new Delivery(c[0], c[1], Instant.ofEpochMilli(Long.parseLong(c[2])),
                Instant.ofEpochMilli(Long.parseLong(c[3]))));
    }
}
