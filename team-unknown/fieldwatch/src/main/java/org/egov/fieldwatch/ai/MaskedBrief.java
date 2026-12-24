package org.egov.fieldwatch.ai;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import org.egov.fieldwatch.config.Limits;

/**
 * All that an AI gets to read about a campaign, whichever AI it is. It is a fixed list of fields, so nothing else can slip in:
 * no worker, supervisor, area, date, campaign, state, note, single record or highest single value. A count of 1 to 4 could point
 * to a few people, so it is written as "under 5". The number of worker days is rounded.
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
record MaskedBrief(int workerDays, List<Option> options) {

    /** Counts are a number, or the text above. */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    /** conditionNumber: which of the rule's conditions changes, from 1, when it has more than one. */
    record Option(String ref, RuleOptions.Kind kind, String title, String measures, Integer conditionNumber, Integer limitNow, Integer typical,
                  Object confirmed, Object dismissed, Map<String, Object> dismissalReasons, List<Limit> limits) {}

    /** allAreas false: only some areas may use it, and areasThatMayUseIt says how many. No area is named. */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    record Limit(int limit, Object wouldFlag, Object falseAlarmsAvoided, Object confirmedKept, Boolean allAreas, Object areasThatMayUseIt) {}

    static MaskedBrief of(int workerDays, Map<String, RuleOptions.Option> byRef) {
        return new MaskedBrief(Limits.current().ai().roundedWorkerDays(workerDays), byRef.entrySet().stream().map(e -> option(e.getKey(), e.getValue())).toList());
    }

    private static Option option(String ref, RuleOptions.Option o) {
        Map<String, Object> reasons = null;
        if (o.dismissalReasons() != null) {
            reasons = new TreeMap<>();
            for (Map.Entry<String, Long> r : o.dismissalReasons().entrySet()) reasons.put(r.getKey(), count(r.getValue().intValue()));
        }
        // A changed limit is offered at its widest safe value. With one limit the AI cannot mix up their numbers.
        List<RuleOptions.Limit> limits = o.kind() == RuleOptions.Kind.CHANGE_LIMIT ? List.of(o.suggested()) : o.limits();
        Integer condition = o.kind() == RuleOptions.Kind.CHANGE_LIMIT && o.rule().when().size() > 1 ? o.condition() + 1 : null;
        return new Option(ref, o.kind(), o.rule().title(), o.meaning(), condition, o.limitNow(), o.typical(), count(o.confirmed()), count(o.dismissed()),
                reasons, limits.stream().map(l -> new Limit(l.limit(), count(l.wouldFlag()), count(l.falseAlarmsAvoided()), count(l.confirmedKept()),
                        l.allAreas(), Boolean.FALSE.equals(l.allAreas()) ? count(areas(o, l.limit())) : null)).toList());
    }

    private static int areas(RuleOptions.Option o, int limit) {
        if (o.evidence() == null) return 0;
        return (int) o.evidence().areas().stream().filter(a -> a.options().stream().anyMatch(x -> x.limit() == limit && x.usable())).count();
    }

    static Object count(Integer n) {
        return Limits.current().ai().masked(n);
    }
}
