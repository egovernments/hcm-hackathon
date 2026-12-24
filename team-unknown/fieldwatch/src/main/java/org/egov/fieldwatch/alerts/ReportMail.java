package org.egov.fieldwatch.alerts;

import java.time.Instant;
import java.util.List;

/**
 * One email about flags that nobody handled in time. It names rules, areas and field supervisors, never a worker, a GPS point or child data.
 *
 * @param flags   all of them, the most urgent first
 * @param manager whether the reader is a campaign manager
 */
record ReportMail(Instant at, List<Flag> flags, boolean manager) {
    /** @param supervisor user id of the field supervisor, or of several. Null when the area has none */
    record Flag(long id, String title, String severity, String area, String supervisor) {}
}
