package org.egov.fieldwatch.checks.signals;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import org.egov.fieldwatch.TestRules;
import org.egov.fieldwatch.checks.Delivery;
import org.egov.fieldwatch.checks.Finding;
import org.egov.fieldwatch.checks.Rule;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

public class DeliveriesInWindowTest {
    static final int LIMIT = 20;
    static final Rule RULE = TestRules.real("R-RATE-01");
    public static final Instant START = Instant.parse("2026-01-15T04:00:00Z");

    public static List<Delivery> deliveries(int count, String worker, Instant start) {
        List<Delivery> list = new ArrayList<>();
        for (int i = 0; i < count; i++) {
            Instant at = start.plusSeconds(i * 10L);
            list.add(new Delivery(worker, "d1/b1/a1/", at, at));
        }
        return list;
    }

    static List<Finding> run(List<Delivery> list) {
        return TestRules.run(new WorkerDeliveries(), RULE, "c1", list, START, LocalDate.of(2026, 1, 15), ZoneId.of("Asia/Kolkata"));
    }

    @ParameterizedTest
    @CsvSource({"19,false", "20,false", "21,true"})
    void flagsOnlyAboveTheLimit(int count, boolean flagged) {
        assertThat(!run(deliveries(count, "W-1", START)).isEmpty()).isEqualTo(flagged);
    }

    @Test
    void windowExcludesExactlyTenMinutes() {
        List<Delivery> list = deliveries(LIMIT, "W-1", START);
        list.addAll(deliveries(1, "W-1", START.plus(Duration.ofMinutes(10))));
        assertThat(run(list)).isEmpty();
    }

    @Test
    void onePeakPerWorkerAndDay() {
        List<Delivery> list = deliveries(LIMIT + 2, "W-1", START);
        list.addAll(deliveries(LIMIT + 5, "W-1", START.plus(Duration.ofHours(2))));
        Instant secondBurst = START.plus(Duration.ofHours(2));
        assertThat(run(list)).singleElement().satisfies(f -> {
            assertThat(f.measured()).isEqualByComparingTo("25");
            assertThat(f.eventAt()).isEqualTo(START.plusSeconds(LIMIT * 10L)); // the first time the limit was passed
            assertThat(f.evidence()).containsEntry("window_start", secondBurst.toString()) // the busiest ten minutes
                    .containsEntry("window_end", secondBurst.plusSeconds((LIMIT + 4) * 10L).toString());
        });
    }

    @Test
    void ofTwoEquallyBusyWindowsTheFirstIsShown() {
        List<Delivery> list = deliveries(LIMIT + 2, "W-1", START);
        list.addAll(deliveries(LIMIT + 2, "W-1", START.plus(Duration.ofHours(2))));
        assertThat(run(list)).singleElement().satisfies(f -> assertThat(f.evidence()).containsEntry("window_start", START.toString()));
    }

    @Test
    void workersAreNotMixed() {
        List<Delivery> list = deliveries(LIMIT, "W-1", START);
        list.addAll(deliveries(LIMIT, "W-2", START));
        assertThat(run(list)).isEmpty();
    }

    @Test
    void dayUsesLocalTime() {
        assertThat(run(deliveries(LIMIT + 1, "W-1", Instant.parse("2026-01-15T19:00:00Z"))))
                .singleElement().satisfies(f -> assertThat(f.day()).hasToString("2026-01-16"));
    }
}
