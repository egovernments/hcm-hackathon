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
import org.egov.fieldwatch.engine.SpotSource;
import org.egov.fieldwatch.engine.SpotSource.Spot;
import org.junit.jupiter.api.Test;

class OneSpotCheckTest {
    private static final LocalDate DAY = LocalDate.of(2026, 1, 15);
    private static final Instant FROM = Instant.parse("2026-01-15T08:00:00Z"), TO = Instant.parse("2026-01-15T08:40:00Z");
    private static final Rule RULE = new Rule("R-SPOT-01", 1, "one_spot", "t", "medium",
            Map.of("max_homes", 20, "max_spot_share_pct", 50), "e", "i", true);

    private static Spot spot(String worker, String area, int homes, int atSpot) {
        return new Spot(worker, area, homes, atSpot, atSpot * 2, FROM, TO);
    }

    private static List<Finding> run(Spot... spots) {
        return OneSpotCheck.evaluate(List.of(spots), DAY, RULE, "CMP-1");
    }

    @Test
    void flagsMoreThanTwentyHomesThatAreMoreThanHalfOfTheDay() {
        assertThat(run(spot("W-1", "d1/b1/f1/", 40, 21), spot("W-2", "d1/b1/f2/", 40, 4), spot("W-3", "d1/b1/f1/", 10, 2)))
                .singleElement().satisfies(f -> {
                    assertThat(f.workerRef()).isEqualTo("W-1");
                    assertThat(f.areaPath()).isEqualTo("d1/b1/f1/");
                    assertThat(f.measured()).isEqualByComparingTo(BigDecimal.valueOf(21));
                    assertThat(f.threshold()).isEqualByComparingTo(BigDecimal.valueOf(20));
                    assertThat(f.eventAt()).isEqualTo(TO);
                    assertThat(f.evidence()).containsOnly(Map.entry("homes_at_the_spot", 21), Map.entry("homes_that_day", 40),
                            Map.entry("deliveries_at_the_spot", 42), Map.entry("first_at", FROM.toString()), Map.entry("last_at", TO.toString()),
                            Map.entry("usual_share_in_block_pct", 20));
                });
    }

    @Test
    void exactlyAtALimitIsNotFlagged() {
        assertThat(run(spot("W-1", "d1/b1/f1/", 20, 20))).isEmpty(); // exactly 20 homes
        assertThat(run(spot("W-1", "d1/b1/f1/", 60, 30))).isEmpty(); // exactly half
    }

    @Test
    void homesInAnotherAreaCountForTheShareToo() {
        assertThat(run(spot("W-1", "d1/b1/f1/", 25, 25), spot("W-1", "d1/b1/f2/", 25, 1))).isEmpty(); // 25 of 50
        assertThat(run(spot("W-1", "d1/b1/f2/", 24, 1), spot("W-1", "d1/b1/f1/", 25, 25))).singleElement()
                .satisfies(f -> assertThat(f.evidence()).containsEntry("homes_that_day", 49).containsEntry("homes_at_the_spot", 25));
    }

    @Test
    void waitsUntilTheDayIsOver() {
        Instant midnight = Instant.parse("2026-01-16T00:00:00Z");
        SpotSource source = mock(SpotSource.class);
        CampaignDay clock = mock(CampaignDay.class);
        OneSpotCheck check = new OneSpotCheck(source, clock,
                new FieldWatchProperties("", ZoneOffset.UTC, "aa", "CMP-1", DAY, List.of(), List.of(), 0, 0, ""));
        when(clock.now()).thenReturn(midnight.minusSeconds(1));
        assertThat(check.run(List.of(), RULE, "CMP-1", ZoneOffset.UTC)).isEmpty();
        verifyNoInteractions(source);
        when(source.spots()).thenReturn(List.of(spot("W-1", "d1/b1/f1/", 40, 21)));
        when(clock.now()).thenReturn(midnight);
        assertThat(check.run(List.of(), RULE, "CMP-1", ZoneOffset.UTC)).hasSize(1);
    }
}
