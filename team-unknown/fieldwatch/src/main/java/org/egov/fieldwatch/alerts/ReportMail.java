package org.egov.fieldwatch.alerts;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;

/**
 * One email about flags. It names rules, areas and field supervisors, never a worker, a GPS point or child data.
 *
 * @param flags all of them, the most urgent first
 */
record ReportMail(Instant at, List<Flag> flags, Reader reader) {
    /** A field supervisor reads about new flags, the others about flags that nobody handled in time. */
    enum Reader { FIELD_SUPERVISOR, DISTRICT_SUPERVISOR, CAMPAIGN_MANAGER }

    /** @param supervisor user id of the field supervisor, or of several. Null when the area has none, and for a new flag */
    record Flag(long id, String title, String severity, String area, BigDecimal measured, BigDecimal threshold, String supervisor) {}

    boolean isNew() {
        return reader == Reader.FIELD_SUPERVISOR;
    }

    boolean isForManager() {
        return reader == Reader.CAMPAIGN_MANAGER;
    }
}
