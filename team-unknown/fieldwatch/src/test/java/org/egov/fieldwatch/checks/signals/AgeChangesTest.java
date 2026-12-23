package org.egov.fieldwatch.checks.signals;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.egov.fieldwatch.TestRules;
import org.egov.fieldwatch.checks.Delivery;
import org.egov.fieldwatch.checks.Finding;
import org.egov.fieldwatch.checks.Rule;
import org.egov.fieldwatch.engine.AgeChangeSource;
import org.egov.fieldwatch.engine.AgeChangeSource.AgeChange;
import org.junit.jupiter.api.Test;

class AgeChangesTest {
    private static final LocalDate DAY = LocalDate.of(2026, 1, 15);
    private static final Instant NOON = Instant.parse("2026-01-15T12:00:00Z"), NIGHT = NOON.plusSeconds(43_200);
    private static final Rule RULE = TestRules.withLimit(TestRules.real("R-AGE-01"), "children_changed", 2);

    /** Doses a minute apart from noon. The first age was changed 10 seconds before its dose, the next 20, and so on. Records arrive an hour later. */
    private static List<AgeChange> changed(String worker, int younger, int older) {
        List<AgeChange> rows = new ArrayList<>();
        for (int i = 0; i < younger + older; i++) {
            Instant given = NOON.plusSeconds(60L * i);
            rows.add(new AgeChange(worker, "d1/b1/f1/", i < younger, given.minusSeconds(10L * (i + 1)), given, given.plusSeconds(3600)));
        }
        return rows;
    }

    private static List<Finding> run(List<AgeChange> rows, Instant now) {
        List<Delivery> all = List.of(new Delivery("W-1", "d1/b1/f1/", NOON, NOON), new Delivery("W-2", "d1/b1/f1/", NOON, NOON));
        AgeChangeSource source = mock(AgeChangeSource.class);
        when(source.changes(10, 1)).thenReturn(rows);
        return TestRules.run(new AgeChanges(source), RULE, "CMP-1", all, now, DAY, ZoneOffset.UTC);
    }

    @Test
    void flagsTheThirdChangeAndSaysWhichWayTheAgesWent() {
        assertThat(run(changed("W-1", 2, 1), NIGHT)).singleElement().satisfies(f -> {
            assertThat(f.workerRef()).isEqualTo("W-1");
            assertThat(f.areaPath()).isEqualTo("d1/b1/f1/");
            assertThat(f.day()).isEqualTo(DAY);
            assertThat(f.measured()).isEqualByComparingTo(BigDecimal.valueOf(3));
            assertThat(f.threshold()).isEqualByComparingTo(BigDecimal.valueOf(2));
            assertThat(f.eventAt()).isEqualTo(NOON.plusSeconds(120));
            assertThat(f.evidence()).containsOnly(Map.entry("changed_to_younger", 2), Map.entry("changed_to_older", 1),
                    Map.entry("usual_seconds_from_change_to_dose", 20L), Map.entry("deliveries_today", 1L),
                    Map.entry("first_at", NOON.minusSeconds(10).toString()));
        });
    }

    @Test
    void twoChangesAreNotFlagged() {
        assertThat(run(changed("W-1", 1, 1), NIGHT)).isEmpty();
        assertThat(run(List.of(), NIGHT)).isEmpty();
    }

    @Test
    void workersAreCountedApart() {
        List<AgeChange> rows = new ArrayList<>(changed("W-1", 2, 0));
        rows.addAll(changed("W-2", 0, 2));
        assertThat(run(rows, NIGHT)).isEmpty();
        rows.addAll(changed("W-2", 0, 1));
        assertThat(run(rows, NIGHT)).singleElement().extracting(Finding::workerRef).isEqualTo("W-2");
    }

    @Test
    void seesOnlyRecordsThatHaveArrived() {
        List<AgeChange> rows = changed("W-1", 3, 0);
        Instant third = NOON.plusSeconds(120 + 3600);
        assertThat(run(rows, third.minusMillis(1))).isEmpty();
        assertThat(run(rows, third)).hasSize(1);
    }
}
