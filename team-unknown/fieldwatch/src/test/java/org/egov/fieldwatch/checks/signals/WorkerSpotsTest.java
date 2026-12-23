package org.egov.fieldwatch.checks.signals;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.verifyNoInteractions;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import org.egov.fieldwatch.TestRules;
import org.egov.fieldwatch.TestSignals;
import org.egov.fieldwatch.checks.Finding;
import org.egov.fieldwatch.engine.HcmDatabase;
import org.junit.jupiter.api.Test;

class WorkerSpotsTest {
    private static final LocalDate DAY = LocalDate.of(2026, 1, 15);
    private static final Instant FROM = Instant.parse("2026-01-15T08:00:00Z"), TO = Instant.parse("2026-01-15T08:40:00Z");
    private static final Instant MIDNIGHT = Instant.parse("2026-01-16T00:00:00Z");

    private static String spot(String worker, String area, int homes, int atSpot) {
        return row(worker, area, homes, atSpot, atSpot * 2, atSpot, 3, 0, 2.04);
    }

    private static String row(String worker, String area, int homes, int atSpot, int children, int positions, int own, int others, double minutes) {
        return """
                {"worker": "%s", "area": "%s", "homes": %d, "at_spot": %d, "children": %d, "positions": %d, "own_homes": %d, "others_homes": %d,
                 "minutes": %s, "first_at": %d, "last_at": %d}""".formatted(worker, area, homes, atSpot, children, positions, own, others, minutes,
                FROM.toEpochMilli(), TO.toEpochMilli());
    }

    /** 40 homes with 80 children at one spot. */
    private static String spot(int positions, int own, int others, double minutes) {
        return row("W-0000000001", "d1/b1/f1/", 40, 40, 80, positions, own, others, minutes);
    }

    private static List<Finding> run(String... spots) {
        return run(TestSignals.giving(List.of(spots)), MIDNIGHT);
    }

    private static List<Finding> run(HcmDatabase hcm, Instant now) {
        return TestRules.run(TestSignals.on(hcm, "worker_spots"), TestRules.real("R-SPOT-01"), "CMP-1", List.of(), now, DAY, ZoneOffset.UTC);
    }

    @Test
    void flagsMoreThanTwentyHomesThatAreMoreThanHalfOfTheDay() {
        assertThat(run(spot("W-0000000001", "d1/b1/f1/", 40, 21), spot("W-0000000002", "d1/b1/f2/", 40, 4), spot("W-0000000003", "d1/b1/f1/", 10, 2)))
                .singleElement().satisfies(f -> {
                    assertThat(f.workerRef()).isEqualTo("W-0000000001");
                    assertThat(f.areaPath()).isEqualTo("d1/b1/f1/");
                    assertThat(f.measured()).isEqualByComparingTo(BigDecimal.valueOf(21));
                    assertThat(f.threshold()).isEqualByComparingTo(BigDecimal.valueOf(20));
                    assertThat(f.eventAt()).isEqualTo(TO);
                    assertThat(f.evidence()).containsOnly(Map.entry("homes_at_the_spot", 21), Map.entry("homes_that_day", 40),
                            Map.entry("deliveries_at_the_spot", 42), Map.entry("first_at", FROM.toString()), Map.entry("last_at", TO.toString()),
                            Map.entry("usual_share_in_block_pct", 20), Map.entry("minutes_between_homes", new BigDecimal("2.0")),
                            Map.entry("homes_same_worker_registered_there", 3));
                });
    }

    @Test
    void exactlyAtALimitIsNotFlagged() {
        assertThat(run(spot("W-0000000001", "d1/b1/f1/", 20, 20))).isEmpty(); // exactly 20 homes
        assertThat(run(spot("W-0000000001", "d1/b1/f1/", 60, 30))).isEmpty(); // exactly half
    }

    @Test
    void homesInAnotherAreaCountForTheShareToo() {
        assertThat(run(spot("W-0000000001", "d1/b1/f1/", 25, 25), spot("W-0000000001", "d1/b1/f2/", 25, 1))).isEmpty(); // 25 of 50
        assertThat(run(spot("W-0000000001", "d1/b1/f2/", 24, 1), spot("W-0000000001", "d1/b1/f1/", 25, 25))).singleElement()
                .satisfies(f -> assertThat(f.evidence()).containsEntry("homes_that_day", 49).containsEntry("homes_at_the_spot", 25));
    }

    @Test
    void aBlockWhereMostWorkersStayAtOneSpotIsNotFlagged() {
        String school = spot("W-0000000001", "d1/b1/f1/", 40, 40), door = spot("W-0000000009", "d1/b2/f9/", 40, 21);
        String[] block = {school, spot("W-0000000002", "d1/b1/f2/", 30, 30), spot("W-0000000003", "d1/b1/f3/", 10, 6), spot("W-0000000004", "d1/b1/f1/", 40, 2),
            spot("W-0000000005", "d1/b1/f1/", 40, 3), door};
        assertThat(run(block)).extracting(Finding::workerRef).containsExactly("W-0000000009"); // the usual worker of block b1 has 60% at one spot
        block[2] = spot("W-0000000003", "d1/b1/f3/", 10, 5); // now exactly half, so most workers there do walk
        assertThat(run(block)).extracting(Finding::workerRef).containsExactlyInAnyOrder("W-0000000001", "W-0000000002", "W-0000000009");
    }

    @Test
    void aBlockWithFewWorkersHasNoUsualWay() {
        assertThat(run(spot("W-0000000001", "d1/b1/f1/", 40, 40), spot("W-0000000002", "d1/b1/f1/", 40, 40), spot("W-0000000003", "d1/b1/f1/", 40, 40),
                spot("W-0000000004", "d1/b1/f1/", 40, 40))).hasSize(4);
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
        HcmDatabase hcm = TestSignals.giving(List.of(spot("W-0000000001", "d1/b1/f1/", 40, 21)));
        assertThat(run(hcm, MIDNIGHT.minusSeconds(1))).isEmpty();
        verifyNoInteractions(hcm);
        assertThat(run(hcm, MIDNIGHT)).hasSize(1);
    }
}
