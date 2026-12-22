package org.egov.fieldwatch.engine;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Component;

/**
 * For each worker, the one place where they recorded the most homes. A place is a square of about 11 metres.
 * Positions are compared inside HCM's database and never selected: a row holds counts and times only.
 */
@Component
public class SpotSource {
    /** homes is every home the worker recorded that day, homesAtSpot those at their busiest place. */
    public record Spot(String workerRef, String areaPath, int homes, int homesAtSpot, int childrenAtSpot, Instant firstAt, Instant lastAt) {}

    // Only what had reached the server when the day ended, like a count at the end of the day.
    private static final String SQL = """
            WITH visit AS MATERIALIZED (
                SELECT t.worker, t.projectid, t.child, t.at, coalesce(m.home, b.person) AS home,
                       CASE WHEN a.latitude <> 0 AND a.longitude <> 0
                            THEN round(a.latitude::numeric, 4) || ',' || round(a.longitude::numeric, 4) END AS place
                FROM unnest(:accounts) AS account(id) CROSS JOIN LATERAL (
                    SELECT clientcreatedby AS worker, projectid, addressid, projectbeneficiaryclientreferenceid AS child, clientcreatedtime AS at
                    FROM project_task
                    WHERE tenantid = :tenant AND createdby = account.id
                      AND createdtime >= :day_start AND createdtime < :day_end -- server time, the indexed column
                      AND status = 'ADMINISTRATION_SUCCESS' AND clientcreatedby <> '' AND projectid <> ''
                      AND clientcreatedtime >= :day_start AND clientcreatedtime < :day_end
                      AND createdtime >= clientcreatedtime
                    OFFSET 0) AS t
                CROSS JOIN LATERAL (SELECT beneficiaryclientreferenceid AS person FROM project_beneficiary
                                    WHERE clientreferenceid = t.child LIMIT 1) AS b
                LEFT JOIN LATERAL (SELECT householdclientreferenceid AS home FROM household_member
                                   WHERE individualclientreferenceid = b.person AND isdeleted IS NOT TRUE LIMIT 1) AS m ON true
                LEFT JOIN LATERAL (SELECT latitude, longitude FROM address WHERE id = t.addressid LIMIT 1) AS a ON true
            ), spot AS (
                SELECT worker, projectid, place, count(DISTINCT home) AS homes, count(DISTINCT child) AS children, min(at) AS first_at, max(at) AS last_at
                FROM visit WHERE place IS NOT NULL GROUP BY 1, 2, 3
            ), everything AS (
                SELECT worker, projectid, count(DISTINCT home) AS homes FROM visit GROUP BY 1, 2
            )
            SELECT DISTINCT ON (s.worker, s.projectid) %s AS worker, s.projectid, e.homes, s.homes AS at_spot, s.children, s.first_at, s.last_at
            FROM spot s JOIN everything e ON e.worker = s.worker AND e.projectid = s.projectid
            ORDER BY s.worker, s.projectid, s.homes DESC, s.first_at
            """.formatted(HcmDatabase.hashed("s.worker", "W"));
    private static final int GROUP = 500;

    private final HcmDatabase hcm;
    private List<Spot> spots;

    SpotSource(HcmDatabase hcm) {
        this.hcm = hcm;
    }

    /** One row per worker and area of this campaign. Read once. */
    public synchronized List<Spot> spots() {
        if (spots == null) {
            Map<String, String> areas = hcm.areas();
            List<Spot> rows = new ArrayList<>();
            hcm.queryByAccount(SQL, GROUP, (rs, n) -> {
                String area = areas.get(rs.getString("projectid"));
                if (area != null) {
                    rows.add(new Spot(rs.getString("worker"), area, rs.getInt("homes"), rs.getInt("at_spot"), rs.getInt("children"),
                            Instant.ofEpochMilli(rs.getLong("first_at")), Instant.ofEpochMilli(rs.getLong("last_at"))));
                }
                return null;
            });
            spots = List.copyOf(rows);
        }
        return spots;
    }
}
