package org.egov.fieldwatch.engine;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/**
 * The stock each worker received and returned, and what they gave out, from HCM's Postgres. Read once, up to the end of the
 * campaign day. Holds hashed worker ids, area paths, product ids, counts and times only.
 * <ul>
 * <li>Stock (HCM stock service): warehouse to staff is an issue, staff to warehouse a return. Whether the worker accepted an
 * issue is the "status" field of additionalDetails (ACCEPTED, IN_TRANSIT, REJECTED). An issue without it counts as accepted.
 * referenceId is the worker's project, so it says which campaign and area the stock belongs to.</li>
 * <li>Given out (HCM project service): task resources marked delivered. One pack covers a child's whole course, so only the
 * first dose (doseIndex 1) uses stock. A record without doseIndex, such as a redose or a single-visit campaign, uses stock too.
 * cycleIndex says the round; without it, the record belongs to round 1.</li>
 * <li>Left out: a product of which a child gets more than one unit, such as 2 to 25 ml of azithromycin from a bottle. Stock
 * counts bottles, and HCM does not hold the bottle size, so the two numbers cannot be compared.</li>
 * </ul>
 */
@Component
public class StockSource {
    /** How far back from the campaign day records are read. Longer than any campaign we replay. */
    static final int LOOKBACK_DAYS = 120;

    public enum Kind { ISSUE, RETURN }

    /** One issue or return. status is null for a return. */
    public record Movement(String workerRef, String areaPath, String product, Kind kind, String status, long quantity, Instant at) {}

    /** What a worker gave out of one product in one round: how much, and the first and last time a record reached the server. */
    public record Given(String workerRef, String areaPath, String product, int cycle, long quantity, Instant firstAt, Instant lastAt) {}

    private static final String FROM = ":day_start - " + LOOKBACK_DAYS + " * 86400000::bigint";

    private static final String MOVEMENTS = """
            SELECT %s AS worker, s.referenceid AS project, s.productvariantid AS product,
                   CASE WHEN s.sendertype = 'WAREHOUSE' THEN 'ISSUE' ELSE 'RETURN' END AS kind,
                   CASE WHEN s.sendertype = 'WAREHOUSE' THEN coalesce(jsonb_path_query_first(s.additionaldetails,
                        '$.fields[*] ? (@.key == "status").value') #>> '{}', 'ACCEPTED') END AS status,
                   s.quantity, s.createdtime
            FROM stock s
            WHERE s.tenantid = :tenant AND NOT coalesce(s.isdeleted, false) AND s.referenceidtype = 'PROJECT'
              AND s.transactiontype = 'DISPATCHED' AND s.quantity > 0
              AND ((s.sendertype = 'WAREHOUSE' AND s.receivertype = 'STAFF' AND s.receiverid <> '')
                OR (s.sendertype = 'STAFF' AND s.receivertype = 'WAREHOUSE' AND s.senderid <> ''))
              AND s.createdtime >= %s AND s.createdtime < :day_end
            """.formatted(HcmDatabase.hashed("CASE WHEN s.sendertype = 'WAREHOUSE' THEN s.receiverid ELSE s.senderid END", "W"), FROM);

    // Hashing after grouping keeps the query well under the 60 second limit on a whole campaign.
    private static final String GIVEN = """
            SELECT %s AS worker, projectid AS project, product, cycle, quantity, first_at, last_at FROM (
              SELECT t.worker, t.projectid, r.productvariantid AS product, t.cycle,
                     sum(r.quantity) AS quantity, min(t.createdtime) AS first_at, max(t.createdtime) AS last_at
              FROM unnest(:accounts) AS account(id) CROSS JOIN LATERAL (
                  SELECT id, clientcreatedby AS worker, projectid, createdtime,
                         jsonb_path_query_first(additionaldetails, '$.fields[*] ? (@.key == "cycleIndex").value') #>> '{}' AS cycle,
                         jsonb_path_query_first(additionaldetails, '$.fields[*] ? (@.key == "doseIndex").value') #>> '{}' AS dose
                  FROM project_task
                  WHERE tenantid = :tenant AND createdby = account.id
                    AND createdtime >= {from} AND createdtime < :day_end -- server time: when the record reached HCM
                    AND clientcreatedby <> '' AND NOT coalesce(isdeleted, false)
                  OFFSET 0) AS t
              JOIN (SELECT given.* FROM unnest(:accounts) AS account(id) CROSS JOIN LATERAL (
                  SELECT taskid, productvariantid, quantity FROM task_resource
                  WHERE tenantid = :tenant AND createdby = account.id
                    AND createdtime >= {from} AND createdtime < :day_end
                    AND isdelivered AND NOT coalesce(isdeleted, false)
                  OFFSET 0) AS given) AS r ON r.taskid = t.id
              WHERE coalesce(ltrim(t.dose, '0'), '1') = '1'
              GROUP BY 1, 2, 3, 4) g
            """.replace("{from}", FROM).formatted(HcmDatabase.hashed("worker", "W"));
    /** Products whose dose is not one pack, from the project type. */
    private static final String NOT_IN_PACKS = """
            SELECT DISTINCT v ->> 'productVariantId' AS product
            FROM eg_cm_campaign_details c JOIN project p ON p.id = c.projectid
            CROSS JOIN LATERAL jsonb_path_query(p.additionaldetails,
                '$.projectType.cycles[*].deliveries[*].doseCriteria[*].ProductVariants[*] ? (@.quantity.double() > 1)') AS v
            WHERE c.tenantid = :tenant AND c.campaignnumber = :campaign""";
    /** Up to four months of records, so a big state is read in small parts. With 300 accounts one part took over 60 seconds. */
    private static final int GROUP = 100;

    private static final Logger log = LoggerFactory.getLogger(StockSource.class);

    private final HcmDatabase hcm;
    private Set<String> notInPacks;
    private List<Movement> movements;
    private List<Given> given;

    StockSource(HcmDatabase hcm) {
        this.hcm = hcm;
    }

    /** Issues and returns of this campaign's workers, oldest first. */
    public synchronized List<Movement> movements() {
        if (movements == null) movements = List.copyOf(loadMovements(hcm.areas()));
        return movements;
    }

    /** What this campaign's workers gave out, by worker, product and round. */
    public synchronized List<Given> given() {
        if (given == null) given = List.copyOf(loadGiven(hcm.areas()));
        return given;
    }

    private Set<String> notInPacks() {
        if (notInPacks == null) {
            notInPacks = Set.copyOf(hcm.query(NOT_IN_PACKS, (rs, n) -> rs.getString("product")));
            if (!notInPacks.isEmpty()) log.info("Stock is not compared for {} product(s): a dose is not one pack", notInPacks.size());
        }
        return notInPacks;
    }

    private List<Movement> loadMovements(Map<String, String> areas) {
        Set<String> skip = notInPacks();
        List<Movement> found = new ArrayList<>();
        hcm.query(MOVEMENTS + " ORDER BY s.createdtime", (rs, n) -> {
            String area = areas.get(rs.getString("project")), product = rs.getString("product");
            if (area != null && !skip.contains(product)) {
                found.add(new Movement(rs.getString("worker"), area, product, Kind.valueOf(rs.getString("kind")),
                        rs.getString("status"), Math.round(rs.getDouble("quantity")), Instant.ofEpochMilli(rs.getLong("createdtime"))));
            }
            return null;
        });
        return found;
    }

    private List<Given> loadGiven(Map<String, String> areas) {
        Set<String> skip = notInPacks();
        List<Given> found = new ArrayList<>();
        hcm.queryByAccount(GIVEN, GROUP, (rs, n) -> {
            String area = areas.get(rs.getString("project")), product = rs.getString("product");
            if (area != null && !skip.contains(product)) {
                found.add(new Given(rs.getString("worker"), area, product, cycle(rs.getString("cycle")),
                        Math.round(rs.getDouble("quantity")), Instant.ofEpochMilli(rs.getLong("first_at")),
                        Instant.ofEpochMilli(rs.getLong("last_at"))));
            }
            return null;
        });
        return found;
    }

    /** The round number the phone saved, or 1 when it saved none or something else. */
    static int cycle(String value) {
        return value != null && value.matches("\\d{1,3}") ? Integer.parseInt(value) : 1;
    }
}
