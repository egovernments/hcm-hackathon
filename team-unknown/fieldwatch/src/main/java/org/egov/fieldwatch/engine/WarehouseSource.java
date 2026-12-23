package org.egov.fieldwatch.engine;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Component;

/**
 * Stock counts made in the warehouses of this campaign, from HCM's stock reconciliation. HCM saves two numbers with each count:
 * what should be there according to the recorded stock movements, and what was counted by hand.
 */
@Component
public class WarehouseSource {
    /** The last count of one product in one warehouse on the campaign day. expected is below zero when more left than arrived. */
    public record Count(String areaPath, String product, long expected, long counted, Instant countedAt) {}

    private static final String SQL = """
            SELECT DISTINCT ON (referenceid, facilityid, productvariantid)
                   referenceid AS project, productvariantid AS product, calculatedcount, physicalrecordedcount, createdtime
            FROM stock_reconciliation_log
            WHERE tenantid = :tenant AND referenceidtype = 'PROJECT' AND NOT coalesce(isdeleted, false)
              AND calculatedcount IS NOT NULL AND physicalrecordedcount IS NOT NULL
              AND createdtime >= :day_start AND createdtime < :day_end
            ORDER BY referenceid, facilityid, productvariantid, createdtime DESC
            """;

    private final HcmDatabase hcm;
    private List<Count> counts;

    WarehouseSource(HcmDatabase hcm) {
        this.hcm = hcm;
    }

    /** Counts in warehouses that belong to one area. A district or state store has no area of its own, so it is left out. */
    public synchronized List<Count> counts() {
        if (counts == null) {
            Map<String, String> areas = hcm.areas();
            List<Count> found = new ArrayList<>();
            hcm.query(SQL, (rs, n) -> {
                String area = areas.get(rs.getString("project"));
                if (area != null && HcmDatabase.isWholePath(area)) {
                    found.add(new Count(area, rs.getString("product"), rs.getLong("calculatedcount"), rs.getLong("physicalrecordedcount"),
                            Instant.ofEpochMilli(rs.getLong("createdtime"))));
                }
                return null;
            });
            counts = List.copyOf(found);
        }
        return counts;
    }
}
