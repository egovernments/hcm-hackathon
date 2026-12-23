package org.egov.fieldwatch.checks;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.egov.fieldwatch.engine.GivenTwiceSource.SecondDose;
import org.junit.jupiter.api.Test;

class GivenTwiceCheckTest {
    private static final LocalDate DAY = LocalDate.of(2026, 1, 15);
    private static final Instant NOON = Instant.parse("2026-01-15T12:00:00Z"), NIGHT = NOON.plusSeconds(43_200);
    private static final Rule RULE = new Rule("R-DUP-01", 3, "given_twice", "t", "high", Map.of("max_children", 2, "round_days", 7), "e", "i", true);

    /** A second dose this many minutes after noon. The first one was 30 minutes earlier for each minute, so the gaps differ. Arrives an hour later. */
    private static SecondDose dose(String worker, String first, int minute, boolean onServer) {
        Instant given = NOON.plusSeconds(60L * minute);
        return new SecondDose(worker, "d1/b1/f1/", first, given.minusSeconds(1800L * (minute + 1)), given, given.plusSeconds(3600), onServer);
    }

    private static List<Finding> run(List<SecondDose> doses, Instant now) {
        List<Delivery> all = List.of(new Delivery("W-1", "d1/b1/f1/", NOON, NOON), new Delivery("W-2", "d1/b1/f1/", NOON, NOON));
        return GivenTwiceCheck.evaluate(doses, all, now, DAY, RULE, "CMP-1");
    }

    @Test
    void flagsTheThirdChildAndSaysWhoCameFirst() {
        List<SecondDose> doses = List.of(dose("W-1", "W-7", 3, false), dose("W-1", "W-7", 0, true), dose("W-1", "W-8", 1, true),
                dose("W-1", "W-1", 2, true));
        assertThat(run(doses, NIGHT)).singleElement().satisfies(f -> {
            assertThat(f.workerRef()).isEqualTo("W-1");
            assertThat(f.areaPath()).isEqualTo("d1/b1/f1/");
            assertThat(f.day()).isEqualTo(DAY);
            assertThat(f.measured()).isEqualByComparingTo(BigDecimal.valueOf(4));
            assertThat(f.threshold()).isEqualByComparingTo(BigDecimal.valueOf(2));
            assertThat(f.eventAt()).isEqualTo(NOON.plusSeconds(120));
            assertThat(f.evidence()).containsOnly(Map.entry("first_dose_by_same_worker", 1L), Map.entry("other_workers_who_came_first", 2),
                    Map.entry("most_shared_with_one_worker", 2L), Map.entry("first_dose_already_on_server", 3L),
                    Map.entry("usual_minutes_between_doses", 60L), Map.entry("deliveries_today", 1L), Map.entry("first_at", NOON.toString()));
        });
    }

    @Test
    void twoChildrenAreNotFlagged() {
        assertThat(run(List.of(dose("W-1", "W-7", 0, true), dose("W-1", "W-7", 1, true)), NIGHT)).isEmpty();
        assertThat(run(List.of(), NIGHT)).isEmpty();
    }

    @Test
    void workersAreCountedApart() {
        List<SecondDose> doses = new ArrayList<>();
        for (int i = 0; i < 2; i++) {
            doses.add(dose("W-1", "W-7", i, true));
            doses.add(dose("W-2", "W-7", i, true));
        }
        assertThat(run(doses, NIGHT)).isEmpty();
        doses.add(dose("W-2", "W-1", 2, true));
        assertThat(run(doses, NIGHT)).singleElement().extracting(Finding::workerRef).isEqualTo("W-2");
    }

    @Test
    void seesOnlyRecordsThatHaveArrived() {
        List<SecondDose> doses = List.of(dose("W-1", "W-7", 0, true), dose("W-1", "W-7", 1, true), dose("W-1", "W-7", 2, true));
        Instant third = NOON.plusSeconds(120 + 3600);
        assertThat(run(doses, third.minusMillis(1))).isEmpty();
        assertThat(run(doses, third)).hasSize(1);
    }
}
