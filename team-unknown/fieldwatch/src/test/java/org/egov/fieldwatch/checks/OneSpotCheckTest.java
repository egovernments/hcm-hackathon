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
            Map.of("max_homes", 20, "max_spot_share_pct", 50, "min_block_workers", 5, "min_seconds_per_home", 90), "e", "i", true);

    private static Spot spot(String worker, String area, int homes, int atSpot) {
        return new Spot(worker, area, homes, atSpot, atSpot * 2, atSpot, 3, 0, 2.04, FROM, TO);
    }

    /** 40 homes with 80 children at one spot. */
    private static Spot spot(int positions, int own, int others, double minutes) {
        return new Spot("W-1", "d1/b1/f1/", 40, 40, 80, positions, own, others, minutes, FROM, TO);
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
                            Map.entry("usual_share_in_block_pct", 20), Map.entry("minutes_between_homes", 2.0),
                            Map.entry("homes_same_worker_registered_there", 3));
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
    void aBlockWhereMostWorkersStayAtOneSpotIsNotFlagged() {
        Spot school = spot("W-1", "d1/b1/f1/", 40, 40), door = spot("W-9", "d1/b2/f9/", 40, 21);
        Spot[] block = {school, spot("W-2", "d1/b1/f2/", 30, 30), spot("W-3", "d1/b1/f3/", 10, 6), spot("W-4", "d1/b1/f1/", 40, 2),
            spot("W-5", "d1/b1/f1/", 40, 3), door};
        assertThat(run(block)).extracting(Finding::workerRef).containsExactly("W-9"); // the usual worker of block b1 has 60% at one spot
        block[2] = spot("W-3", "d1/b1/f3/", 10, 5); // now exactly half, so most workers there do walk
        assertThat(run(block)).extracting(Finding::workerRef).containsExactlyInAnyOrder("W-1", "W-2", "W-9");
    }

    @Test
    void aBlockWithFewWorkersHasNoUsualWay() {
        assertThat(run(spot("W-1", "d1/b1/f1/", 40, 40), spot("W-2", "d1/b1/f1/", 40, 40), spot("W-3", "d1/b1/f1/", 40, 40),
                spot("W-4", "d1/b1/f1/", 40, 40))).hasSize(4);
    }

    @Test
    void homesThatOthersRegisteredThereAreRealNeighbours() {
        assertThat(run(spot(40, 0, 21, 2))).isEmpty();
        assertThat(run(spot(40, 0, 20, 2))).hasSize(1); // exactly half
        assertThat(run(spot(40, 40, 0, 2))).hasSize(1); // the worker's own registrations are no excuse
    }

    @Test
    void aStuckPositionCountsOnlyWhenHomesCameTooFast() {
        assertThat(run(spot(8, 0, 0, 1.5))).isEmpty(); // one position for ten children, 90 seconds from home to home
        assertThat(run(spot(8, 0, 0, 1.49))).hasSize(1);
        assertThat(run(spot(9, 0, 0, 1.5))).hasSize(1); // the position did change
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
