package org.egov.fieldwatch.checks;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.egov.fieldwatch.engine.ClockSource.Ahead;
import org.junit.jupiter.api.Test;

class PhoneClockCheckTest {
    private static final LocalDate DAY = LocalDate.of(2026, 1, 15);
    private static final Instant NOON = Instant.parse("2026-01-15T12:00:00Z");
    private static final Rule RULE = new Rule("R-CLOCK-01", 1, "phone_clock", "t", "medium",
            Map.of("spare_minutes", 5, "max_records", 4), "e", "i", true);

    /** Records arriving a minute apart from noon, each saved this many seconds later than it arrived. */
    private static List<Ahead> ahead(String worker, int count, long seconds) {
        List<Ahead> rows = new ArrayList<>();
        for (int i = 0; i < count; i++) {
            Instant arrived = NOON.plusSeconds(60L * i);
            rows.add(new Ahead(worker, "d1/b1/f1/", arrived.plusSeconds(seconds), arrived));
        }
        return rows;
    }

    private static List<Finding> run(List<Ahead> rows, Instant now) {
        return PhoneClockCheck.evaluate(rows, now, DAY, RULE, "CMP-1");
    }

    @Test
    void flagsTheFifthRecordAtTheTimeItArrived() {
        assertThat(run(ahead("W-1", 6, 7200), NOON.plusSeconds(3600))).singleElement().satisfies(f -> {
            assertThat(f.workerRef()).isEqualTo("W-1");
            assertThat(f.areaPath()).isEqualTo("d1/b1/f1/");
            assertThat(f.day()).isEqualTo(DAY);
            assertThat(f.measured()).isEqualByComparingTo(BigDecimal.valueOf(6));
            assertThat(f.threshold()).isEqualByComparingTo(BigDecimal.valueOf(4));
            assertThat(f.eventAt()).isEqualTo(NOON.plusSeconds(240));
            assertThat(f.evidence()).containsOnly(Map.entry("records_not_checked", 6), Map.entry("most_minutes_ahead", 120L),
                    Map.entry("first_arrived_at", NOON.toString()));
        });
    }

    @Test
    void fourRecordsOrExactlyFiveMinutesAreNotFlagged() {
        assertThat(run(ahead("W-1", 4, 7200), NOON.plusSeconds(3600))).isEmpty();
        assertThat(run(ahead("W-1", 9, 300), NOON.plusSeconds(3600))).isEmpty();
        assertThat(run(ahead("W-1", 9, 301), NOON.plusSeconds(3600))).hasSize(1);
    }

    @Test
    void seesOnlyRecordsThatHaveArrivedAndCountsWorkersApart() {
        List<Ahead> rows = new ArrayList<>(ahead("W-1", 5, 7200));
        rows.addAll(ahead("W-2", 4, 7200));
        assertThat(run(rows, NOON.plusSeconds(239))).isEmpty();
        assertThat(run(rows, NOON.plusSeconds(240))).extracting(Finding::workerRef).containsExactly("W-1");
    }
}
