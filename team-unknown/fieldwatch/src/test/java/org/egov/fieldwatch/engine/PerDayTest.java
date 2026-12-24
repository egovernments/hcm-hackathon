package org.egov.fieldwatch.engine;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.LocalDate;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;

class PerDayTest {
    private static final LocalDate DAY = LocalDate.of(2026, 1, 15);

    private final AtomicReference<LocalDate> today = new AtomicReference<>(DAY);
    private final AtomicInteger reads = new AtomicInteger();
    private final PerDay<Integer> kept = new PerDay<>(today::get);

    @Test
    void isReadOnceForEachDay() {
        assertThat(kept.get(reads::incrementAndGet)).isEqualTo(1);
        assertThat(kept.get(reads::incrementAndGet)).isEqualTo(1);
        today.set(DAY.plusDays(1));
        assertThat(kept.get(reads::incrementAndGet)).isEqualTo(2);
        assertThat(kept.get(reads::incrementAndGet)).isEqualTo(2);
    }

    /** Yesterday's rows must not be used today, also not after a failed read. */
    @Test
    void aFailedReadIsTriedAgain() {
        kept.get(reads::incrementAndGet);
        today.set(DAY.plusDays(1));
        assertThatThrownBy(() -> kept.get(() -> {
            throw new IllegalStateException("away");
        })).hasMessage("away");
        assertThat(kept.get(reads::incrementAndGet)).isEqualTo(2);
    }
}
