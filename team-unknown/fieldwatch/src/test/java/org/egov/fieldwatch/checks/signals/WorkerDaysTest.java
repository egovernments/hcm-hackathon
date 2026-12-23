package org.egov.fieldwatch.checks.signals;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import org.egov.fieldwatch.checks.Delivery;
import org.egov.fieldwatch.checks.Reading;
import org.egov.fieldwatch.checks.Rule;
import org.egov.fieldwatch.checks.RunContext;
import org.egov.fieldwatch.checks.SignalInput;
import org.junit.jupiter.api.Test;

class WorkerDaysTest {
    private static final ZoneId INDIA = ZoneId.of("Asia/Kolkata");
    private static final LocalDate DAY = LocalDate.parse("2026-01-15");
    private static final Instant NINE = Instant.parse("2026-01-15T03:30:00Z"); // 09:00 in India
    private final WorkerDays signal = new WorkerDays();

    private List<Reading> read(Map<String, Object> params, int... minutes) {
        List<Delivery> day = Arrays.stream(minutes).mapToObj(m -> NINE.plusSeconds(60L * m)).map(t -> new Delivery("W-1", "a/", t, t)).toList();
        Rule rule = Rule.builder().id("R-X-01").signal("worker_day").params(params).build();
        return signal.read(new SignalInput(new RunContext(day, "c", NINE, DAY, INDIA), rule, signal.info()));
    }

    private static int value(Reading reading, String metric) {
        return reading.metrics().get(metric).value().intValue();
    }

    @Test
    void everyNumberOfTheDay() {
        assertThat(read(Map.of("min_deliveries", 1), 0, 10, 20, 30, 45, 240)).singleElement().satisfies(r -> {
            assertThat(value(r, "areas")).isEqualTo(1);
            assertThat(value(r, "hours_worked")).isEqualTo(4);
            assertThat(value(r, "longest_gap_minutes")).isEqualTo(195);
            assertThat(value(r, "even_gaps_pct")).isEqualTo(50);
            assertThat(value(r, "last_window_pct")).isEqualTo(16);
            assertThat(r.day()).isEqualTo(DAY);
            assertThat(r.at()).isEqualTo(NINE.plusSeconds(240 * 60));
        });
    }

    @Test
    void aSingleRecordHasNoGaps() {
        assertThat(read(Map.of("min_deliveries", 1), 5)).singleElement().satisfies(r -> {
            assertThat(value(r, "longest_gap_minutes")).isZero();
            assertThat(value(r, "even_gaps_pct")).isZero();
        });
    }

    @Test
    void aShortDayIsLeftOut() {
        assertThat(read(Map.of("min_deliveries", 4), 0, 10, 20)).isEmpty();
        assertThat(read(Map.of("min_deliveries", 3), 0, 10, 20)).hasSize(1);
    }
}
