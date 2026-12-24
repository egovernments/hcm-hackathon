package org.egov.fieldwatch.engine;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import lombok.extern.slf4j.Slf4j;
import org.egov.fieldwatch.config.TuningProperties;
import org.springframework.stereotype.Component;

/**
 * The stock each worker received and returned, and what they gave out, from HCM's Postgres. Read once, up to the end of the
 * campaign day. Holds hashed worker ids, area paths, product ids, counts and times only.
 * <ul>
 * <li>Stock (HCM stock service): warehouse to staff is an issue, staff to warehouse a return. Whether the receiver confirmed a
 * shipment is the "status" field of additionalDetails (ACCEPTED, IN_TRANSIT, REJECTED): the worker for an issue, the store
 * for a return. A shipment without it counts as accepted. referenceId is the worker's project, so it says which campaign and
 * area the stock belongs to.</li>
 * <li>Shipments nobody confirmed (any route, any product: SMC packs, azithromycin bottles, bednets): the newer app confirms with
 * the status, the older app with a separate RECEIVED record carrying the same waybill number. A shipment is open when its
 * status is still IN_TRANSIT at the end of the day, or it has no status but a waybill, and no RECEIVED record with that waybill
 * reached the server by then. HCM keeps only the latest status, so a shipment confirmed after the day (lastModifiedTime)
 * counts as open on it. An older-app shipment without a waybill (returns) cannot be matched to its receipt, so it is left out.</li>
 * <li>Scan to receive (field app v2.1): a CDD who scans the store's QR code saves a RECEIVED record that names the dispatch in
 * additionalFields.dispatchClientReferenceId, and the dispatch itself stays IN_TRANSIT. Such a dispatch counts as accepted, as
 * the app itself counts it (StockCalculationUtils.claimedInboundDispatchRefs).</li>
 * <li>Given out (HCM project service): task resources marked delivered. One pack covers a child's whole course, so only the
 * first dose (doseIndex 1) uses stock. A record without doseIndex, such as a redose or a single-visit campaign, uses stock too.
 * cycleIndex says the round; without it, the record belongs to round 1.</li>
 * <li>Left out: a product of which a child gets more than one unit, such as 2 to 25 ml of azithromycin from a bottle. Stock
 * counts bottles, and HCM does not hold the bottle size, so the two numbers cannot be compared.</li>
 * </ul>
 */
@Slf4j
@Component
public class StockSource {
    /** How far back from the campaign day records are read. Longer than any campaign we replay. */

    public enum Kind { ISSUE, RETURN }

    /** One issue or return. status is whether the receiver confirmed it: ACCEPTED, IN_TRANSIT or REJECTED. */
    public record Movement(String workerRef, String areaPath, String product, Kind kind, String status, long quantity, Instant at) {}

    /** What a worker gave out of one product in one round: how much, and the first and last time a record reached the server. */
    public record Given(String workerRef, String areaPath, String product, int cycle, long quantity, Instant firstAt, Instant lastAt) {}

    /** Where an unconfirmed shipment went: to a worker, back from a worker, or between two stores. */
    public enum Route { TO_WORKER, RETURN_TO_STORE, BETWEEN_STORES }

    /**
     * A shipment the receiver had not confirmed by the end of the day. workerRef is the worker it went to or came from, null
     * between stores. areaPath is the area of the project it was sent for.
     */
    public record Shipment(Route route, String workerRef, String areaPath, String product, long quantity, Instant sentAt) {}

    // {lookback_days} is set from fieldwatch.tuning.stock.lookback-days when the source is made.
    private static final String FROM = ":day_start - {lookback_days} * 86400000::bigint";

    private static final String OPEN_SHIPMENTS = """
            SELECT s.sendertype, s.receivertype, %s AS worker, s.referenceid AS project, s.productvariantid AS product,
                   s.quantity, s.createdtime, s.clientreferenceid
            FROM stock s
            CROSS JOIN LATERAL (SELECT jsonb_path_query_first(s.additionaldetails,
                   '$.fields[*] ? (@.key == "status").value') #>> '{}' AS status) st
            WHERE s.tenantid = :tenant AND NOT coalesce(s.isdeleted, false) AND s.referenceidtype = 'PROJECT'
              AND s.transactiontype = 'DISPATCHED' AND s.quantity > 0
              AND s.sendertype IN ('WAREHOUSE', 'STAFF') AND s.receivertype IN ('WAREHOUSE', 'STAFF')
              AND NOT (s.sendertype = 'STAFF' AND s.receivertype = 'STAFF')
              AND s.createdtime >= %s AND s.createdtime < :day_end
              AND (st.status = 'IN_TRANSIT' OR coalesce(s.lastmodifiedtime, 0) >= :day_end AND st.status IN ('ACCEPTED', 'REJECTED')
                OR st.status IS NULL AND coalesce(s.waybillnumber, '') <> '')
              AND NOT EXISTS (SELECT 1 FROM stock r WHERE coalesce(s.waybillnumber, '') <> '' AND r.waybillnumber = s.waybillnumber
                    AND r.tenantid = s.tenantid AND r.transactiontype = 'RECEIVED' AND NOT coalesce(r.isdeleted, false)
                    AND r.createdtime < :day_end)
            ORDER BY s.createdtime
            """.formatted(HcmDatabase.hashed(
                    "CASE WHEN s.receivertype = 'STAFF' THEN s.receiverid WHEN s.sendertype = 'STAFF' THEN s.senderid ELSE '' END", "W"), FROM);

    private static final String MOVEMENTS = """
            SELECT %s AS worker, s.referenceid AS project, s.productvariantid AS product,
                   CASE WHEN s.sendertype = 'WAREHOUSE' THEN 'ISSUE' ELSE 'RETURN' END AS kind,
                   coalesce(jsonb_path_query_first(s.additionaldetails,
                        '$.fields[*] ? (@.key == "status").value') #>> '{}', 'ACCEPTED') AS status,
                   s.quantity, s.createdtime, s.clientreferenceid
            FROM stock s
            WHERE s.tenantid = :tenant AND NOT coalesce(s.isdeleted, false) AND s.referenceidtype = 'PROJECT'
              AND s.transactiontype = 'DISPATCHED' AND s.quantity > 0
              AND ((s.sendertype = 'WAREHOUSE' AND s.receivertype = 'STAFF' AND s.receiverid <> '')
                OR (s.sendertype = 'STAFF' AND s.receivertype = 'WAREHOUSE' AND s.senderid <> ''))
              AND s.createdtime >= %s AND s.createdtime < :day_end
            """.formatted(HcmDatabase.hashed("CASE WHEN s.sendertype = 'WAREHOUSE' THEN s.receiverid ELSE s.senderid END", "W"), FROM);

    /** Dispatches that a v2.1 receipt names, received by the end of the day. */
    private static final String SCAN_RECEIPTS = """
            SELECT DISTINCT jsonb_path_query_first(additionaldetails,
                   '$.fields[*] ? (@.key == "dispatchClientReferenceId").value') #>> '{}' AS dispatch
            FROM stock
            WHERE tenantid = :tenant AND transactiontype = 'RECEIVED' AND NOT coalesce(isdeleted, false)
              AND createdtime >= %s AND createdtime < :day_end
              AND jsonb_path_exists(additionaldetails, '$.fields[*] ? (@.key == "dispatchClientReferenceId")')
            """.formatted(FROM);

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
    /** This long after midnight every record of the day is in the table. Only the day itself counts here, so later ones change nothing. */
    private static final Duration ALL_WRITTEN = Duration.ofHours(1);

    private final HcmDatabase hcm;
    /** Up to four months of records, so a big state is read in small parts. With 300 accounts one part took over 60 seconds. */
    private final int accountsPerQuery;
    private final String openShipmentsSql;
    private final String movementsSql;
    private final String scanReceiptsSql;
    private final String givenSql;
    private Set<String> notInPacks;
    private final PerDay<Set<String>> scanReceived;
    private final PerDay<List<Movement>> movements;
    private final PerDay<List<Given>> given;
    private final PerDay<List<Shipment>> openShipments;

    StockSource(HcmDatabase hcm, TuningProperties tuning) {
        this.hcm = hcm;
        this.scanReceived = new PerDay<>(hcm);
        this.movements = new PerDay<>(hcm);
        this.given = new PerDay<>(hcm);
        this.openShipments = new PerDay<>(hcm);
        this.accountsPerQuery = tuning.stock().accountsPerQuery();
        String days = String.valueOf(tuning.stock().lookbackDays());
        this.openShipmentsSql = OPEN_SHIPMENTS.replace("{lookback_days}", days);
        this.movementsSql = MOVEMENTS.replace("{lookback_days}", days);
        this.scanReceiptsSql = SCAN_RECEIPTS.replace("{lookback_days}", days);
        this.givenSql = GIVEN.replace("{lookback_days}", days);
    }

    /** Issues and returns of this campaign's workers, oldest first. */
    public synchronized List<Movement> movements() {
        return movements.get(() -> List.copyOf(loadMovements(hcm.areas())));
    }

    /** What this campaign's workers gave out, by worker, product and round. */
    public synchronized List<Given> given() {
        return given.getUntil(hcm.dayEnd().plus(ALL_WRITTEN), () -> List.copyOf(loadGiven(hcm.areas())));
    }

    /** Shipments of this campaign that the receiver had not confirmed by the end of the day, oldest first. */
    public synchronized List<Shipment> openShipments() {
        return openShipments.get(() -> List.copyOf(loadOpenShipments(hcm.areas())));
    }

    private List<Shipment> loadOpenShipments(Map<String, String> areas) {
        Set<String> received = scanReceived();
        List<Shipment> found = new ArrayList<>();
        hcm.query(openShipmentsSql, (rs, n) -> {
            String area = areas.get(rs.getString("project"));
            if (area == null || received.contains(rs.getString("clientreferenceid"))) return null;
            Route route = "STAFF".equals(rs.getString("receivertype")) ? Route.TO_WORKER
                    : "STAFF".equals(rs.getString("sendertype")) ? Route.RETURN_TO_STORE : Route.BETWEEN_STORES;
            found.add(new Shipment(route, route == Route.BETWEEN_STORES ? null : rs.getString("worker"), area, rs.getString("product"),
                    Math.round(rs.getDouble("quantity")), Instant.ofEpochMilli(rs.getLong("createdtime"))));
            return null;
        });
        return found;
    }

    /** Dispatches received by scanning the store's QR code (v2.1), whose own status was never updated. */
    private Set<String> scanReceived() {
        return scanReceived.get(() -> {
            // A HashSet, because older dispatches have no client reference and an immutable set refuses to look up null.
            Set<String> refs = new HashSet<>(hcm.query(scanReceiptsSql, (rs, n) -> rs.getString("dispatch")));
            refs.remove(null);
            if (!refs.isEmpty()) log.info("{} dispatch(es) were received by scanning a QR code", refs.size());
            return Collections.unmodifiableSet(refs);
        });
    }

    private Set<String> notInPacks() {
        if (notInPacks == null) {
            notInPacks = Set.copyOf(hcm.query(NOT_IN_PACKS, (rs, n) -> rs.getString("product")));
            if (!notInPacks.isEmpty()) log.info("Stock is not compared for {} product(s): a dose is not one pack", notInPacks.size());
        }
        return notInPacks;
    }

    private List<Movement> loadMovements(Map<String, String> areas) {
        Set<String> skip = notInPacks(), received = scanReceived();
        List<Movement> found = new ArrayList<>();
        hcm.query(movementsSql + " ORDER BY s.createdtime", (rs, n) -> {
            String area = areas.get(rs.getString("project")), product = rs.getString("product");
            if (area != null && !skip.contains(product)) {
                String status = received.contains(rs.getString("clientreferenceid")) ? "ACCEPTED" : rs.getString("status");
                found.add(new Movement(rs.getString("worker"), area, product, Kind.valueOf(rs.getString("kind")),
                        status, Math.round(rs.getDouble("quantity")), Instant.ofEpochMilli(rs.getLong("createdtime"))));
            }
            return null;
        });
        return found;
    }

    private List<Given> loadGiven(Map<String, String> areas) {
        Set<String> skip = notInPacks();
        List<Given> found = new ArrayList<>();
        hcm.queryByAccount(givenSql, accountsPerQuery, (rs, n) -> {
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
