package org.egov.fieldwatch.checks;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.math.BigDecimal;
import java.math.RoundingMode;

/** One comparison of a rule, such as deliveries_in_window GT 20. With a subject it applies only to readings about a worker, or an area. */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record Condition(String metric, Op op, BigDecimal limit, Subject subject) {
    public enum Op {
        GT, GTE, LT, LTE;

        public boolean test(BigDecimal value, BigDecimal limit) {
            int order = value.compareTo(limit);
            return switch (this) {
                case GT -> order > 0;
                case GTE -> order >= 0;
                case LT -> order < 0;
                case LTE -> order <= 0;
            };
        }

        /** The higher the value, the worse. */
        public boolean upwards() {
            return this == GT || this == GTE;
        }
    }

    boolean appliesTo(Reading reading) {
        return subject == null || subject == reading.subject();
    }

    /** False when the reading does not have this number. */
    boolean holds(Reading reading) {
        Measure measure = reading.metrics().get(metric);
        return measure != null && op.test(measure.value(), limit);
    }

    /** The first whole number that meets the condition: 21 for GT 20. */
    int firstOver() {
        return op == Op.GT ? limit.setScale(0, RoundingMode.FLOOR).intValue() + 1 : limit.setScale(0, RoundingMode.CEILING).intValue();
    }
}
