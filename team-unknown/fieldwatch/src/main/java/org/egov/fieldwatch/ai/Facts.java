package org.egov.fieldwatch.ai;

import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.annotation.JsonInclude;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;

/**
 * Everything the AI sees about one district, sent through the AI agent. Workers, supervisors and areas appear only under labels made
 * for this one run (W1, S1, A1). The way back from a label stays in the engine, in Keys. What supervisors wrote is never part of it:
 * only whether a finding or an outcome was written.
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record Facts(List<RuleFact> rules, List<AreaFact> areas, List<SupervisorFact> supervisors, List<FlagFact> flags,
                    long olderFlagsLeftOut, List<EarlierInsight> earlierInsights, @JsonIgnore Keys keys) {

    /** Counts cover the whole period, also flags left out of the list. */
    public record RuleFact(String rule, String title, String explanation, String innocentReason, long flags, long open,
                           long closed, long dismissed, Map<String, Long> dismissalReasons) {}

    public record AreaFact(String area, String inside, long flags) {}

    /** Field supervisors only. */
    public record SupervisorFact(String supervisor, long flags, long finished, long dismissed, long reviewStartedLate,
                                 long finishedLate, long finishedWithoutContact) {}

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record FlagFact(String ref, String rule, String severity, int level, String worker, String area, String supervisor,
                           long daysAgo, int hour, BigDecimal measured, BigDecimal limit, String status,
                           boolean reviewStartedLate, boolean finishedLate, Long minutesToReview, Long minutesToFinish,
                           String dismissalReason, String contactMade, String actionType, Boolean findingWritten,
                           Boolean outcomeWritten) {}

    /** What supervisors decided about earlier insights. This is how the next run learns. */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record EarlierInsight(String type, String title, String area, List<String> rules, String decision, String reason,
                                 long similarFlagsSince) {}

    /** Labels back to the real values. Never sent. */
    public record Keys(Map<String, Long> flagIds, Map<String, String> areas, Map<String, String> supervisors) {}
}
