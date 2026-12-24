package org.egov.fieldwatch.engine;

import java.time.Instant;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.function.BinaryOperator;
import java.util.function.Supplier;

/**
 * Rows from HCM that are read once for each campaign day. The newest two days are kept, because the late records of a day are looked at on the next.
 * An analysis on demand reads only the workers with new records again, and joins their rows with the ones it has.
 */
final class PerDay<T> {
    private static final int DAYS = 2;

    /** @param by the analysis that read the rows, or null outside one */
    private record Kept<T>(T value, Window by) {
        Instant until() {
            return by == null ? null : by.until();
        }
    }

    private final Supplier<LocalDate> today;
    private final HcmDatabase hcm;
    private final Map<LocalDate, Kept<T>> kept = new LinkedHashMap<>();

    PerDay(Supplier<LocalDate> today) {
        this.today = today;
        this.hcm = null;
    }

    PerDay(HcmDatabase hcm) {
        this.today = hcm::day;
        this.hcm = hcm;
    }

    /** In an analysis with something new, everything is read again. */
    T get(Supplier<T> read) {
        return get(read, null, null);
    }

    /** @param join puts the rows of the workers with new records into the rows there were */
    T get(Supplier<T> read, BinaryOperator<T> join) {
        return get(read, join, null);
    }

    /** For rows that no later record can change once this time has passed. */
    T getUntil(Instant settled, Supplier<T> read) {
        return get(read, null, settled);
    }

    private synchronized T get(Supplier<T> read, BinaryOperator<T> join, Instant settled) {
        LocalDate now = today.get();
        Window window = hcm == null ? null : hcm.window();
        Kept<T> before = kept.get(now);
        if (before != null && (window == null || window == before.by())) return before.value();
        boolean follows = before != null && window.follows(before.until());
        T value;
        if (follows && (!window.changed() || settled != null && !before.until().isBefore(settled))) {
            value = before.value();
        } else if (follows && join != null) {
            value = join.apply(before.value(), hcm.onlyChanged(read));
        } else {
            if (before == null && kept.size() >= DAYS) kept.remove(kept.keySet().iterator().next()); // before the read, so three days are never in memory
            value = read.get();
        }
        kept.put(now, new Kept<>(value, window));
        return value;
    }
}
