package org.egov.fieldwatch.engine;

import java.time.LocalDate;
import java.util.Objects;
import java.util.function.Supplier;

/** Something read from HCM once for a campaign day and kept in memory. The next day of a replay reads it again. */
final class PerDay<T> {
    private final Supplier<LocalDate> today;
    private LocalDate day;
    private T value;

    PerDay(Supplier<LocalDate> today) {
        this.today = today;
    }

    synchronized T get(Supplier<T> read) {
        LocalDate now = today.get();
        if (value == null || !Objects.equals(day, now)) {
            value = null; // the old day's rows are not needed while the new ones are read
            value = read.get();
            day = now;
        }
        return value;
    }
}
