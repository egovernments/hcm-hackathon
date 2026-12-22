package org.egov.fieldwatch.learn;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import org.egov.fieldwatch.checks.Rule;

/**
 * Works out a better limit for a rule from the flags people dismissed. Pure logic: no database, no AI.
 * It only suggests. A person approves or rejects every change.
 */
public final class LimitAdvisor {
    /** Dismissals needed before a limit is suggested. */
    public static final int MIN_DISMISSALS = 3;
    /** Only these reasons say the limit was wrong. "Approved hours", for example, says nothing about the limit. */
    public static final Set<String> LIMIT_REASONS = Set.of("THRESHOLD_TOO_STRICT", "BULK_ENTRY", "GPS_ERROR");

    /** The parameter a check compares with the measured value, and what that value counts. */
    public record Limit(String param, String unit) {}

    // Each check names its limit differently. In all of them a flag is raised when measured is above the limit.
    private static final Map<String, Limit> LIMITS = Map.of(
            "delivery_rate", new Limit("max_events", "deliveries in {window_minutes} min"),
            "outside_area", new Limit("max_share_pct", "% of deliveries far from the area centre"),
            "load_mismatch", new Limit("max_unaccounted_pct", "% of issued stock unaccounted for"),
            "outside_hours", new Limit("max_events", "deliveries before {start_hour}:00 or after {end_hour}:00"),
            "late_sync", new Limit("max_wait_hours", "hours a record waited to sync"),
            "coverage_gap", new Limit("max_uncovered_pct", "% of the target with no recorded visit"),
            "duplicate_beneficiary", new Limit("max_records_per_day", "records for one beneficiary in a day"));

    private LimitAdvisor() {}

    /** Empty when the check is not in the map, so a new check gets no suggestions until it is added. */
    public static Optional<Limit> limitOf(Rule rule) {
        return Optional.ofNullable(LIMITS.get(rule.check())).filter(l -> rule.params().get(l.param()) instanceof Number)
                .map(l -> {
                    String unit = l.unit();
                    for (Map.Entry<String, Object> p : rule.params().entrySet()) {
                        unit = unit.replace("{" + p.getKey() + "}", String.valueOf(p.getValue()));
                    }
                    return new Limit(l.param(), unit);
                });
    }

    /**
     * The highest dismissed value, but always below the lowest confirmed one, so no confirmed flag would be lost.
     * Whole numbers only. Empty when there are too few dismissals or the result is not above today's limit.
     */
    public static Optional<BigDecimal> suggest(BigDecimal current, List<BigDecimal> dismissed, List<BigDecimal> confirmed) {
        if (dismissed.size() < MIN_DISMISSALS) return Optional.empty();
        BigDecimal proposed = up(dismissed.stream().max(BigDecimal::compareTo).orElseThrow());
        if (!confirmed.isEmpty()) {
            proposed = proposed.min(up(confirmed.stream().min(BigDecimal::compareTo).orElseThrow()).subtract(BigDecimal.ONE));
        }
        return proposed.compareTo(current) > 0 ? Optional.of(proposed) : Optional.empty();
    }

    private static BigDecimal up(BigDecimal value) {
        return value.setScale(0, RoundingMode.CEILING);
    }
}
