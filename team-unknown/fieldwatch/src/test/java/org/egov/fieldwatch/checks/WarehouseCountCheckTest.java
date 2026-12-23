package org.egov.fieldwatch.checks;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.engine.CampaignDay;
import org.egov.fieldwatch.engine.WarehouseSource;
import org.egov.fieldwatch.engine.WarehouseSource.Count;
import org.junit.jupiter.api.Test;

class WarehouseCountCheckTest {
    private static final LocalDate DAY = LocalDate.of(2026, 1, 15);
    private static final Instant EVENING = Instant.parse("2026-01-15T17:00:00Z");
    private static final Rule RULE = new Rule("R-COUNT-01", 1, "warehouse_count", "t", "medium",
            Map.of("max_difference_pct", 5, "min_units", 10), "e", "i", true);

    private static Count count(String area, String product, long expected, long counted) {
        return new Count(area, product, expected, counted, EVENING);
    }

    private static List<Finding> run(Count... counts) {
        return WarehouseCountCheck.evaluate(List.of(counts), DAY, RULE, "CMP-1");
    }

    @Test
    void flagsTheAreaWithTheProductThatDiffersMost() {
        assertThat(run(count("d1/b1/f1/", "SPAQ1", 1000, 949), count("d1/b1/f1/", "SPAQ2", 1000, 1200), count("d1/b1/f1/", "OTHER", 5, 5)))
                .singleElement().satisfies(f -> {
                    assertThat(f.workerRef()).isNull();
                    assertThat(f.areaPath()).isEqualTo("d1/b1/f1/");
                    assertThat(f.measured()).isEqualByComparingTo(BigDecimal.valueOf(200));
                    assertThat(f.threshold()).isEqualByComparingTo(BigDecimal.valueOf(50));
                    assertThat(f.eventAt()).isEqualTo(EVENING);
                    assertThat(f.evidence()).containsOnly(Map.entry("packs_in_the_records", 1000L), Map.entry("packs_counted", 1200L),
                            Map.entry("fewer_than_recorded", false), Map.entry("records_below_zero", false),
                            Map.entry("counts_that_differ", 2), Map.entry("counts_that_day", 3));
                });
    }

    @Test
    void exactlyAtTheLimitIsNotFlagged() {
        assertThat(run(count("d1/b1/f1/", "P", 1000, 950))).isEmpty(); // exactly 5%
        assertThat(run(count("d1/b1/f1/", "P", 1000, 949))).hasSize(1);
        assertThat(run(count("d1/b1/f1/", "P", 20, 10))).isEmpty(); // exactly 10 packs
        assertThat(run(count("d1/b1/f1/", "P", 20, 9))).singleElement()
                .satisfies(f -> assertThat(f.evidence()).containsEntry("fewer_than_recorded", true));
    }

    @Test
    void recordsBelowZeroAreComparedWithTheSmallestLimit() {
        assertThat(run(count("d1/b1/f1/", "P", -500, 0))).singleElement().satisfies(f -> {
            assertThat(f.threshold()).isEqualByComparingTo(BigDecimal.TEN);
            assertThat(f.evidence()).containsEntry("records_below_zero", true);
        });
        assertThat(run(count("d1/b1/f1/", "P", 0, 11))).singleElement()
                .satisfies(f -> assertThat(f.evidence()).containsEntry("records_below_zero", false));
    }

    @Test
    void eachAreaHasItsOwnFlag() {
        assertThat(run(count("d1/b1/f1/", "P", 100, 0), count("d1/b1/f2/", "P", 100, 0), count("d1/b2/f3/", "P", 100, 100)))
                .extracting(Finding::areaPath).containsExactly("d1/b1/f1/", "d1/b1/f2/");
    }

    @Test
    void waitsUntilTheDayIsOver() {
        Instant midnight = Instant.parse("2026-01-16T00:00:00Z");
        WarehouseSource source = mock(WarehouseSource.class);
        CampaignDay clock = mock(CampaignDay.class);
        WarehouseCountCheck check = new WarehouseCountCheck(source, clock,
                new FieldWatchProperties("", ZoneOffset.UTC, "aa", "CMP-1", DAY, List.of(), List.of(), 0, 0, ""));
        when(clock.now()).thenReturn(midnight.minusSeconds(1));
        assertThat(check.run(List.of(), RULE, "CMP-1", ZoneOffset.UTC)).isEmpty();
        verifyNoInteractions(source);
        when(source.counts()).thenReturn(List.of(count("d1/b1/f1/", "P", 100, 0)));
        when(clock.now()).thenReturn(midnight);
        assertThat(check.run(List.of(), RULE, "CMP-1", ZoneOffset.UTC)).hasSize(1);
    }
}
