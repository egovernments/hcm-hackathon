package org.egov.fieldwatch.alerts;

import java.time.Duration;
import java.time.Instant;
import java.util.List;

/**
 * What one email about overdue flags says. It names rules, areas and field supervisors, never a worker, a GPS point or
 * child data.
 *
 * @param flags   the most urgent ones, at most as many as the email may list
 * @param manager whether the reader is a campaign manager
 */
record OverdueMail(Instant at, List<Count> counts, List<Late> flags, boolean manager) {
    record Count(String severity, long flags) {}

    /** @param supervisor user id of the field supervisor, or of several. Null when the area has none */
    record Late(long id, String title, String severity, String area, String supervisor, Duration open) {}

    long total() {
        return counts.stream().mapToLong(Count::flags).sum();
    }
}
