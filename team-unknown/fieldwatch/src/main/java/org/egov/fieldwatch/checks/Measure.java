package org.egov.fieldwatch.checks;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Map;

/**
 * One number of a reading.
 *
 * @param value    compared with the limit
 * @param shown    the same number as the flag shows it, rounded
 * @param steps    for a count: when and where it reached 1, 2, 3 and so on. Empty when the reading has one time and place
 * @param evidence what the flag card shows when a rule uses this number
 */
public record Measure(BigDecimal value, BigDecimal shown, List<Step> steps, Map<String, Object> evidence) {
    /** The moment a count went up by one, and the area it happened in. */
    public record Step(Instant at, String areaPath) {}

    public static Measure of(long value) {
        return of(BigDecimal.valueOf(value));
    }

    public static Measure of(BigDecimal value) {
        return new Measure(value, value, List.of(), Map.of());
    }

    public static Measure of(BigDecimal value, BigDecimal shown) {
        return new Measure(value, shown, List.of(), Map.of());
    }

    /** A count with one step for each item. */
    public static Measure count(List<Step> steps, Map<String, Object> evidence) {
        return new Measure(BigDecimal.valueOf(steps.size()), BigDecimal.valueOf(steps.size()), steps, evidence);
    }
}
