package org.egov.fieldwatch.engine;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import org.egov.fieldwatch.checks.Delivery;
import org.springframework.stereotype.Component;

/** Reads the deliveries of one campaign day from HCM's project_task table. */
@Component
public class DeliverySource {
    // Several rows exist per dose, so keep successful ones and count each beneficiary once per worker.
    private static final String SQL = """
            SELECT DISTINCT ON (clientcreatedby, projectbeneficiaryclientreferenceid)
                   %s AS worker, projectid, clientcreatedtime, createdtime
            FROM unnest(:accounts) AS account(id) CROSS JOIN LATERAL (
                SELECT clientcreatedby, projectbeneficiaryclientreferenceid, projectid, clientcreatedtime, createdtime
                FROM project_task
                WHERE tenantid = :tenant AND createdby = account.id
                  AND createdtime >= :day_start AND createdtime <= :replay_end -- server time, the indexed column
                  AND status = 'ADMINISTRATION_SUCCESS' AND clientcreatedby <> '' AND projectid <> ''
                  AND clientcreatedtime >= :day_start AND clientcreatedtime < :day_end
                  AND createdtime >= clientcreatedtime
                OFFSET 0) AS task
            ORDER BY clientcreatedby, projectbeneficiaryclientreferenceid, clientcreatedtime, createdtime
            """.formatted(HcmDatabase.hashed("clientcreatedby", "W"));

    private final HcmDatabase hcm;

    DeliverySource(HcmDatabase hcm) {
        this.hcm = hcm;
    }

    public List<Delivery> loadDay() {
        return load(Map.of());
    }

    /** Another day of the same campaign, with the records that arrived within the same time after it. */
    public List<Delivery> loadDay(LocalDate date) {
        return load(hcm.timesOf(date));
    }

    private List<Delivery> load(Map<String, Object> times) {
        Map<String, String> areas = hcm.areas();
        return hcm.queryByAccount(SQL, HcmDatabase.ALL, times, (rs, n) -> {
            String area = areas.get(rs.getString("projectid"));
            return area == null ? null : new Delivery(rs.getString("worker"), area,
                    Instant.ofEpochMilli(rs.getLong("clientcreatedtime")), Instant.ofEpochMilli(rs.getLong("createdtime")));
        }).stream().filter(Objects::nonNull).toList();
    }
}
