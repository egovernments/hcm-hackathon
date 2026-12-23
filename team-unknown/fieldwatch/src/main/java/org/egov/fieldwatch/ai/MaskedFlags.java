package org.egov.fieldwatch.ai;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.stream.Collectors;

/**
 * All that the AI gets to read about open flags. It is a fixed list of fields: no flag id, worker, supervisor, area, date, campaign,
 * state, note or measured value. Flags that look the same once masked are one line.
 */
record MaskedFlags(List<RuleHistory> rules, List<Line> flags) {
    /** Fewer decisions than this say too little. */
    static final int ENOUGH = 5;
    private static final int OFTEN_PCT = 60;
    private static final int MANY = 5;

    enum Band { UP_TO_1_5X, UP_TO_2X, UP_TO_3X, OVER_3X, LIMIT_ZERO }

    enum Nearby { ONE, FEW, MANY }

    enum History { OFTEN_CONFIRMED, OFTEN_DISMISSED, MIXED, LITTLE }

    enum Because {
        FAR_ABOVE_LIMIT, JUST_ABOVE_LIMIT, OFTEN_CONFIRMED, OFTEN_DISMISSED, LITTLE_HISTORY, SEVERAL_RULES, MANY_NEARBY, HIGH_SEVERITY;

        private static final Set<Because> FOR_FIRST = Set.of(FAR_ABOVE_LIMIT, OFTEN_CONFIRMED, SEVERAL_RULES);
        private static final Set<Because> FOR_LATER = Set.of(JUST_ABOVE_LIMIT, OFTEN_DISMISSED);

        /** Whether this reason is enough for the priority. Many flags nearby or a high severity can only come on top of another one. */
        boolean supports(FlagOrder.Priority priority) {
            return switch (priority) {
                case FIRST -> FOR_FIRST.contains(this);
                case LATER -> FOR_LATER.contains(this);
                case NORMAL -> true;
            };
        }

        /** The engine's own check of a reason the AI gave. */
        boolean isTrueFor(Look look) {
            return switch (this) {
                case FAR_ABOVE_LIMIT -> look.band() == Band.UP_TO_3X || look.band() == Band.OVER_3X;
                case JUST_ABOVE_LIMIT -> look.band() == Band.UP_TO_1_5X;
                case OFTEN_CONFIRMED -> look.history() == History.OFTEN_CONFIRMED;
                case OFTEN_DISMISSED -> look.history() == History.OFTEN_DISMISSED;
                case LITTLE_HISTORY -> look.history() == History.LITTLE;
                case SEVERAL_RULES -> look.otherRulesToday() > 0;
                case MANY_NEARBY -> look.sameRuleNearby() == Nearby.MANY;
                case HIGH_SEVERITY -> look.severity().equals("high");
            };
        }
    }

    record RuleHistory(String rule, String title, String innocentReason, Object confirmed, Object dismissed, Map<String, Object> dismissalReasons) {}

    /** What is left of a flag once it is masked. */
    record Look(String rule, String severity, Band band, int otherRulesToday, Nearby sameRuleNearby, History history) {
        String key() {
            return String.join("|", rule, severity, band.name(), String.valueOf(otherRulesToday), sameRuleNearby.name(), history.name());
        }
    }

    record Line(String ref, String rule, String severity, Band band, int otherRulesToday, Nearby sameRuleNearby, History history) {
        static Line of(String ref, Look look) {
            return new Line(ref, look.rule(), look.severity(), look.band(), look.otherRulesToday(), look.sameRuleNearby(), look.history());
        }
    }

    /** A decided flag of this state, from any campaign. */
    record Decided(String rule, BigDecimal measured, boolean confirmed, String reason) {
        BigDecimal distance(BigDecimal value) {
            return measured.subtract(value).abs();
        }
    }

    static Band band(BigDecimal measured, BigDecimal limit) {
        if (limit.signum() <= 0) return Band.LIMIT_ZERO;
        double times = measured.divide(limit, 4, RoundingMode.HALF_UP).doubleValue();
        return times <= 1.5 ? Band.UP_TO_1_5X : times <= 2 ? Band.UP_TO_2X : times <= 3 ? Band.UP_TO_3X : Band.OVER_3X;
    }

    static Nearby nearby(int flags) {
        return flags >= MANY ? Nearby.MANY : flags > 1 ? Nearby.FEW : Nearby.ONE;
    }

    /**
     * What happened to the flags of this rule that were most like this one, which means closest in value. The limit may have been raised
     * since, so how far a flag was above its limit then says little.
     */
    static History history(String rule, BigDecimal measured, List<Decided> decided) {
        List<Decided> same = decided.stream().filter(d -> d.rule().equals(rule)).sorted(Comparator.comparing(d -> d.distance(measured))).toList();
        if (same.size() < ENOUGH) return History.LITTLE;
        // The closest tenth. Flags as close as the last of them belong to it as well, so their order does not matter.
        BigDecimal reach = same.get(Math.max(ENOUGH, same.size() / 10) - 1).distance(measured);
        List<Decided> alike = same.stream().filter(d -> d.distance(measured).compareTo(reach) <= 0).toList();
        long confirmed = alike.stream().filter(Decided::confirmed).count() * 100 / alike.size();
        return confirmed >= OFTEN_PCT ? History.OFTEN_CONFIRMED : confirmed <= 100 - OFTEN_PCT ? History.OFTEN_DISMISSED : History.MIXED;
    }

    static RuleHistory history(String rule, String title, String innocentReason, List<Decided> decided) {
        List<Decided> same = decided.stream().filter(d -> d.rule().equals(rule)).toList();
        int confirmed = (int) same.stream().filter(Decided::confirmed).count();
        Map<String, Object> reasons = same.stream().filter(d -> !d.confirmed() && d.reason() != null)
                .collect(Collectors.groupingBy(Decided::reason, TreeMap::new, Collectors.collectingAndThen(Collectors.counting(),
                        n -> MaskedBrief.count(n.intValue()))));
        return new RuleHistory(rule, title, innocentReason, MaskedBrief.count(confirmed), MaskedBrief.count(same.size() - confirmed), reasons);
    }
}
