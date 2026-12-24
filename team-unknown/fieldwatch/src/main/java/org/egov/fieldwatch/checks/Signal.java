package org.egov.fieldwatch.checks;

import java.util.List;
import java.util.Map;

/** Measures one thing, such as a worker's deliveries. It never decides: limits and conditions belong to the rule. */
public interface Signal {
    SignalInfo info();

    List<Reading> read(SignalInput input);

    /** Evidence that compares a flag with the others of the same rule, such as the usual value in the block. */
    default Map<String, Object> compare(Hit hit, List<Hit> all) {
        return Map.of();
    }

    /** True when it gives a reading for every worker who worked, and not only for those with a problem. Only then is there a usual value. */
    default boolean readsEveryWorker() {
        return false;
    }

    /** It can only judge a finished day: this many hours after its end. Null: it measures while the records arrive. */
    default Integer hoursAfterDay() {
        return null;
    }

    /**
     * The worst reading of a worker or area that broke the rule.
     *
     * @param first    the condition that gives the flag its value and limit
     * @param readings how many readings of the same worker or area broke the rule
     */
    record Hit(Reading reading, Condition first, int readings) {
        public Measure measure() {
            return reading.metrics().get(first.metric());
        }
    }
}
