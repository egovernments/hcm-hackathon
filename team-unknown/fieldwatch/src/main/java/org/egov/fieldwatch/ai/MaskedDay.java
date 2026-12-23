package org.egov.fieldwatch.ai;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.List;
import org.egov.fieldwatch.config.Limits;

/**
 * All that the AI gets to read about a campaign day. It is a fixed list of fields: no worker, supervisor, name or number of an area,
 * date, campaign, state, note or single record. An area with fewer than fieldwatch.limits.ai.smallest-count workers is left out, because a
 * middle value of so few people could point to one of them. The number of workers is rounded.
 */
record MaskedDay(ComparedWith comparedWith, List<Area> areas) {
    enum ComparedWith { LAST_CAMPAIGN, OTHER_AREAS }

    enum Kind { PATTERN, RULE }

    record Area(String ref, int workers, List<Signal> signals) {}

    /** Counts are a number, or "under 5". */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    record Signal(String ref, boolean standsOut, Kind kind, String title, String measures, String innocentReason, Integer typicalHere, Integer usual, Integer usualHigh,
                  Object workersAbove, Object flagged, Object stillOpen, Object confirmedBefore, Object dismissedBefore) {}

    static int rounded(int workers) {
        return Limits.current().ai().roundedWorkers(workers);
    }
}
