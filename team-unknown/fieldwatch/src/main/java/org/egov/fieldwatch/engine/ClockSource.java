package org.egov.fieldwatch.engine;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Component;

/**
 * Records that reached the server before the phone says they were saved. That is not possible, so the phone's clock is ahead.
 * Every other check leaves such records out, because it cannot trust their time.
 */
@Component
public class ClockSource {
    /** One such record. savedAt is phone time and wrong, arrivedAt is server time. */
    public record Ahead(String workerRef, String areaPath, Instant savedAt, Instant arrivedAt) {}

    private static final String SQL = """
            SELECT %s AS worker, t.projectid, t.clientcreatedtime, t.createdtime
            FROM unnest(:accounts) AS account(id) CROSS JOIN LATERAL (
                SELECT clientcreatedby, projectid, clientcreatedtime, createdtime FROM project_task
                WHERE tenantid = :tenant AND createdby = account.id
                  AND createdtime >= :day_start AND createdtime < :day_end -- server time, the only clock to trust here
                  AND clientcreatedtime > createdtime AND clientcreatedby <> '' AND projectid <> ''
                OFFSET 0) AS t
            """.formatted(HcmDatabase.hashed("t.clientcreatedby", "W"));

    private final HcmDatabase hcm;
    private List<Ahead> records;

    ClockSource(HcmDatabase hcm) {
        this.hcm = hcm;
    }

    /** Every task of this campaign that arrived on the campaign day with a later phone time, by any margin. Read once. */
    public synchronized List<Ahead> records() {
        if (records == null) {
            Map<String, String> areas = hcm.areas();
            List<Ahead> found = new ArrayList<>();
            hcm.queryByAccount(SQL, HcmDatabase.ALL, (rs, n) -> {
                String area = areas.get(rs.getString("projectid"));
                if (area != null) {
                    found.add(new Ahead(rs.getString("worker"), area, Instant.ofEpochMilli(rs.getLong("clientcreatedtime")),
                            Instant.ofEpochMilli(rs.getLong("createdtime"))));
                }
                return null;
            });
            records = List.copyOf(found);
        }
        return records;
    }
}
