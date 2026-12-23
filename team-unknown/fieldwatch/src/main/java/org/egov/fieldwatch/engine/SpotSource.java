package org.egov.fieldwatch.engine;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.egov.fieldwatch.config.TuningProperties;
import org.springframework.stereotype.Component;

/**
 * For each worker, the one place where they recorded the most homes. A place is a square of about 11 metres.
 * Positions are compared inside HCM's database and never selected: a row holds counts and times only.
 */
@Component
public class SpotSource {
    /**
     * homes is every home the worker recorded that day, homesAtSpot those at their busiest place. positions is how many different exact
     * positions the phone gave there. ownHomes and othersHomes were already registered at this place before, by this worker or by others.
     */
    public record Spot(String workerRef, String areaPath, int homes, int homesAtSpot, int childrenAtSpot, int positions,
                       int ownHomes, int othersHomes, double minutesBetweenHomes, Instant firstAt, Instant lastAt) {}

    // Only what had reached the server when the day ended, like a count at the end of the day.
    // A delivery that carries the position saved with a home on an earlier day does not tell where the worker was, so it has no place.
    private static final String SQL = """
            WITH visit AS MATERIALIZED (
                SELECT t.worker, t.projectid, t.child, t.at, coalesce(m.home, b.person) AS home, a.latitude, a.longitude,
                       CASE WHEN a.latitude <> 0 AND a.longitude <> 0 AND (h.latitude = a.latitude AND h.longitude = a.longitude) IS NOT TRUE
                            THEN round(a.latitude::numeric, 4) || ',' || round(a.longitude::numeric, 4) END AS place,
                       CASE WHEN abs(h.latitude - a.latitude) < 0.0002 AND abs(h.longitude - a.longitude) < 0.0002 -- about 20 metres
                            THEN h.worker = t.worker END AS own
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
                LEFT JOIN LATERAL (SELECT r.clientcreatedby AS worker, p.latitude, p.longitude FROM household r JOIN address p ON p.id = r.addressid
                                   WHERE r.clientreferenceid = m.home AND r.clientcreatedtime < :day_start LIMIT 1) AS h ON true
            ), spot AS (
                SELECT worker, projectid, place, count(DISTINCT home) AS homes, count(DISTINCT child) AS children, min(at) AS first_at, max(at) AS last_at,
                       count(DISTINCT (latitude, longitude)) AS positions, count(DISTINCT home) FILTER (WHERE own) AS own_homes,
                       count(DISTINCT home) FILTER (WHERE NOT own) AS others_homes
                FROM visit WHERE place IS NOT NULL GROUP BY 1, 2, 3
            ), busiest AS (
                SELECT DISTINCT ON (worker, projectid) * FROM spot ORDER BY worker, projectid, homes DESC, first_at
            ), pace AS (
                SELECT worker, projectid, place, percentile_cont(0.5) WITHIN GROUP (ORDER BY gap) / 60000 AS minutes FROM (
                    SELECT worker, projectid, place, min(at) - lag(min(at)) OVER (PARTITION BY worker, projectid, place ORDER BY min(at)) AS gap
                    FROM visit JOIN busiest USING (worker, projectid, place) GROUP BY worker, projectid, place, home) AS g
                GROUP BY 1, 2, 3
            ), everything AS (
                SELECT worker, projectid, count(DISTINCT home) AS homes FROM visit GROUP BY 1, 2
            )
            SELECT %s AS worker, s.projectid, e.homes, s.homes AS at_spot, s.children, s.positions, s.own_homes, s.others_homes,
                   coalesce(p.minutes, 0) AS minutes, s.first_at, s.last_at
            FROM busiest s JOIN everything e USING (worker, projectid) JOIN pace p USING (worker, projectid, place)
            """.formatted(HcmDatabase.hashed("s.worker", "W"));

    private final HcmDatabase hcm;
    private final int accountsPerQuery;
    private List<Spot> spots;

    SpotSource(HcmDatabase hcm, TuningProperties tuning) {
        this.hcm = hcm;
        this.accountsPerQuery = tuning.spot().accountsPerQuery();
    }

    /** One row per worker and area of this campaign. Read once. */
    public synchronized List<Spot> spots() {
        if (spots == null) {
            Map<String, String> areas = hcm.areas();
            List<Spot> rows = new ArrayList<>();
            hcm.queryByAccount(SQL, accountsPerQuery, (rs, n) -> {
                String area = areas.get(rs.getString("projectid"));
                if (area != null) {
                    rows.add(new Spot(rs.getString("worker"), area, rs.getInt("homes"), rs.getInt("at_spot"), rs.getInt("children"),
                            rs.getInt("positions"), rs.getInt("own_homes"), rs.getInt("others_homes"), rs.getDouble("minutes"),
                            Instant.ofEpochMilli(rs.getLong("first_at")), Instant.ofEpochMilli(rs.getLong("last_at"))));
                }
                return null;
            });
            spots = List.copyOf(rows);
        }
        return spots;
    }
}
