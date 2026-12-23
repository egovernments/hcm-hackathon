package org.egov.fieldwatch.ai;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

/**
 * All that an AI gets to read about a campaign, whichever AI it is. It is a fixed list of fields, so nothing else can slip in:
 * no worker, supervisor, area, date, campaign, state, note, single record or highest single value. A count of 1 to 4 could point
 * to a few people, so it is written as "under 5". The number of worker days is rounded.
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
record MaskedBrief(int workerDays, List<Option> options) {
    static final int SMALLEST_COUNT = 5;
    private static final String FEW = "under " + SMALLEST_COUNT;

    /** Counts are a number, or the text above. */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    record Option(String ref, RuleOptions.Kind kind, String title, String measures, Integer limitNow, Integer typical, Object confirmed,
                  Object dismissed, Map<String, Object> dismissalReasons, List<Limit> limits) {}

    @JsonInclude(JsonInclude.Include.NON_NULL)
    record Limit(int limit, Object wouldFlag, Object falseAlarmsAvoided, Object confirmedKept) {}

    static MaskedBrief of(int workerDays, Map<String, RuleOptions.Option> byRef) {
        return new MaskedBrief((workerDays + 5) / 10 * 10, byRef.entrySet().stream().map(e -> option(e.getKey(), e.getValue())).toList());
    }

    private static Option option(String ref, RuleOptions.Option o) {
        Map<String, Object> reasons = null;
        if (o.dismissalReasons() != null) {
            reasons = new TreeMap<>();
            for (Map.Entry<String, Long> r : o.dismissalReasons().entrySet()) reasons.put(r.getKey(), count(r.getValue().intValue()));
        }
        // A raised limit keeps every confirmed flag, so the highest one is the best. With one limit the AI cannot mix up their numbers.
        List<RuleOptions.Limit> limits = o.kind() == RuleOptions.Kind.CHANGE_LIMIT ? o.limits().subList(o.limits().size() - 1, o.limits().size()) : o.limits();
        return new Option(ref, o.kind(), o.rule().title(), o.meaning(), o.limitNow(), o.typical(), count(o.confirmed()), count(o.dismissed()), reasons,
                limits.stream().map(l -> new Limit(l.limit(), count(l.wouldFlag()), count(l.falseAlarmsAvoided()), count(l.confirmedKept()))).toList());
    }

    static Object count(Integer n) {
        return n != null && n > 0 && n < SMALLEST_COUNT ? FEW : n;
    }
}
