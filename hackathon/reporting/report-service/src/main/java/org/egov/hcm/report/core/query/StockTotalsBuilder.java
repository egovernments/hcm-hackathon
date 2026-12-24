package org.egov.hcm.report.core.query;

import static org.egov.hcm.report.port.AnalyticsStorePort.TENANT;

import java.util.Set;
import java.util.stream.Collectors;

final class StockTotalsBuilder implements DatasetBuilder {

    private static final String LOST = "r.reason IN ('LOST_IN_TRANSIT', 'LOST_IN_STORAGE', 'DAMAGED_IN_TRANSIT', 'DAMAGED_IN_STORAGE')";
    private static final String IN = "r.side.6 = 'in'";
    private static final String OUT = "r.side.6 = 'out'";
    private static final String OLD = "r.entry_type = ''";

    @Override
    public Set<String> tables() {
        return Set.of();
    }

    @Override
    public Set<String> filters() {
        return Set.of();
    }

    @Override
    public String relation(QueryBuilder.Build build) {
        String levels = build.levels().stream()
                .map(level -> "argMaxIf(r." + level + ", (" + OUT + " OR " + OLD + ", r.record_id), r." + level + " != '') AS " + level)
                .collect(Collectors.joining(", "));
        // An older record has no entry type and speaks for the one who made it, a newer dispatch for both ends.
        return "SELECT r.tenant_id AS tenant_id, r.side.1 AS holder_id, r.side.3 AS holder_type, max(r.side.2) AS holder_name,"
                + " maxIf(r.side.5, " + IN + " AND r.side.4 = 'Health Facility') AS supplier_name, r.product_name AS product_name, " + levels
                + total("received", IN + " AND NOT " + LOST
                        + " AND (r.entry_type = 'ISSUED' AND r.status = 'ACCEPTED' OR " + OLD + " AND r.reason != 'RETURNED')")
                + total("issued", OUT + " AND NOT " + LOST + " AND (r.entry_type = 'ISSUED' AND r.status != 'REJECTED' OR " + OLD + ")")
                + total("returned_in", IN + " AND (r.entry_type = 'RETURNED' AND r.status = 'ACCEPTED' OR " + OLD + " AND r.reason = 'RETURNED')")
                + total("returned_out", OUT + " AND r.entry_type = 'RETURNED' AND r.status != 'REJECTED'")
                + total("lost", OUT + " AND r.status != 'REJECTED' AND " + LOST)
                + total("in_transit", IN + " AND r.status = 'IN_TRANSIT' AND NOT " + LOST)
                + "\nFROM (SELECT *, arrayJoin([(sender_id, sender_name, sender_type, receiver_type, receiver_name, 'out'),"
                + " (receiver_id, receiver_name, receiver_type, sender_type, sender_name, 'in')]) AS side FROM " + build.mainTable()
                + " AS m WHERE m.tenant_id = " + TENANT + " AND " + build.campaign("m.") + ") AS r"
                + "\nWHERE r.side.1 != '' AND if(" + OUT + ", r.event_type = 'DISPATCHED', (" + OLD + ") = (r.event_type = 'RECEIVED'))"
                + "\nGROUP BY r.tenant_id, holder_id, holder_type, product_name";
    }

    private static String total(String name, String condition) {
        return ", sumIf(r.quantity, " + condition + ") AS " + name;
    }
}
