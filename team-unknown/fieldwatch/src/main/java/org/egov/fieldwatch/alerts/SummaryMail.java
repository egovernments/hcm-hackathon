package org.egov.fieldwatch.alerts;

import java.time.Instant;
import java.util.List;

/**
 * What one summary says. It holds counts, rule titles and the reader's own areas, never a worker, a GPS point or child data.
 *
 * @param since      up to where the reader's last summary counted
 * @param supervises whether there are supervisors below the reader
 */
record SummaryMail(Instant slot, Instant since, List<String> areas, boolean supervises, Counts counts, List<Kind> kinds) {
    /**
     * raised, closed and dismissed: since the last summary. mine: open, and the reader may decide on it. The other open ones are still with the
     * supervisors below. late, soon and escalated count only mine: past the deadline, due before the next summary, and moved up a level.
     */
    record Counts(long raised, long high, long medium, long low, long open, long mine, long late, long soon, long escalated, long closed,
                  long dismissed) {
        long handled() {
            return closed + dismissed;
        }

        long below() {
            return open - mine;
        }
    }

    /** New flags of one rule. */
    record Kind(String title, long flags) {}

    boolean isEmpty() {
        return counts.raised() == 0 && counts.open() == 0 && counts.handled() == 0;
    }
}
