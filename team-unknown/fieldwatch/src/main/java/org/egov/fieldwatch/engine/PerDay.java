package org.egov.fieldwatch.engine;

import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.function.Supplier;

/** Something read from HCM once for a campaign day and kept in memory. Two days are kept, because the last records of a day arrive on the next one. */
final class PerDay<T> {
    private static final int DAYS = 2;

    private final Supplier<LocalDate> today;
    private final Map<LocalDate, T> kept = new LinkedHashMap<>();

    PerDay(Supplier<LocalDate> today) {
        this.today = today;
    }

    synchronized T get(Supplier<T> read) {
        LocalDate now = today.get();
        T value = kept.get(now);
        if (value == null) {
            if (kept.size() >= DAYS) kept.remove(kept.keySet().iterator().next()); // before the read, so three days are never in memory
            value = read.get();
            kept.put(now, value);
        }
        return value;
    }
}
