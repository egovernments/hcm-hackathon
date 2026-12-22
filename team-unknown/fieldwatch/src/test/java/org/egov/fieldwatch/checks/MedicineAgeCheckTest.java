package org.egov.fieldwatch.checks;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.egov.fieldwatch.engine.MedicineSource.WrongAge;
import org.junit.jupiter.api.Test;

class MedicineAgeCheckTest {
    private static final LocalDate DAY = LocalDate.of(2026, 1, 15);
    private static final Instant NOON = Instant.parse("2026-01-15T12:00:00Z"), NIGHT = NOON.plusSeconds(43_200);
    private static final Rule RULE = new Rule("R-DOSE-01", 1, "medicine_age", "t", "high",
            Map.of("max_children", 2, "tolerance_months", 1), "e", "i", true);

    /** Children given the wrong medicine a minute apart from noon. Each record arrives an hour later. */
    private static List<WrongAge> wrong(String worker, int tooYoung, int tooOld) {
        List<WrongAge> rows = new ArrayList<>();
        for (int i = 0; i < tooYoung + tooOld; i++) {
            Instant at = NOON.plusSeconds(60L * i);
            rows.add(new WrongAge(worker, "d1/b1/f1/", i < tooYoung, at, at.plusSeconds(3600)));
        }
        return rows;
    }

    private static List<Finding> run(List<WrongAge> rows, Instant now) {
        List<Delivery> all = List.of(new Delivery("W-1", "d1/b1/f1/", NOON, NOON), new Delivery("W-2", "d1/b1/f1/", NOON, NOON));
        return MedicineAgeCheck.evaluate(rows, all, now, DAY, RULE, "CMP-1");
    }

    @Test
    void flagsTheThirdChildAndSaysHowManyWereTooYoungOrTooOld() {
        assertThat(run(wrong("W-1", 2, 1), NIGHT)).singleElement().satisfies(f -> {
            assertThat(f.workerRef()).isEqualTo("W-1");
            assertThat(f.areaPath()).isEqualTo("d1/b1/f1/");
            assertThat(f.day()).isEqualTo(DAY);
            assertThat(f.measured()).isEqualByComparingTo(BigDecimal.valueOf(3));
            assertThat(f.threshold()).isEqualByComparingTo(BigDecimal.valueOf(2));
            assertThat(f.eventAt()).isEqualTo(NOON.plusSeconds(120));
            assertThat(f.evidence()).containsOnly(Map.entry("too_young_for_the_medicine", 2), Map.entry("too_old_for_the_medicine", 1),
                    Map.entry("children_that_day", 1L), Map.entry("first_at", NOON.toString()));
        });
    }

    @Test
    void twoChildrenAreNotFlagged() {
        assertThat(run(wrong("W-1", 1, 1), NIGHT)).isEmpty();
    }

    @Test
    void workersAreCountedApart() {
        List<WrongAge> rows = new ArrayList<>(wrong("W-1", 2, 0));
        rows.addAll(wrong("W-2", 0, 2));
        assertThat(run(rows, NIGHT)).isEmpty();
    }

    @Test
    void seesOnlyRecordsThatHaveArrived() {
        List<WrongAge> rows = wrong("W-1", 3, 0);
        Instant third = NOON.plusSeconds(120 + 3600);
        assertThat(run(rows, third.minusMillis(1))).isEmpty();
        assertThat(run(rows, third)).hasSize(1);
    }
}
