package org.egov.fieldwatch.checks;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.egov.fieldwatch.engine.StockSource.Given;
import org.egov.fieldwatch.engine.StockSource.Kind;
import org.egov.fieldwatch.engine.StockSource.Movement;
import org.junit.jupiter.api.Test;

/**
 * Stock against what was given out, with made-up workers and two products. The campaign day is 12 June, in India time.
 * The scenarios are the ones seen in a real campaign: balanced, more given out than received, a product never issued, stock
 * not yet accepted, stock in the bag during a round, and stock left after a round closed.
 */
class LoadMismatchCheckTest {
    private static final ZoneId ZONE = ZoneId.of("Asia/Kolkata");
    private static final LocalDate DAY = LocalDate.of(2026, 6, 12);
    private static final String AREA = "d1/b1/v1/";
    private static final Rule MORE = new Rule("R-LOAD-01", 2, "load_mismatch", "More stock given out than received", "high",
            Map.of("mode", "gave_out_more", "max_unaccounted_pct", 5, "min_units", 10), "e", "i", true);
    private static final Rule LEFT = new Rule("R-LOAD-02", 1, "load_mismatch", "Stock not given out or returned after the round", "medium",
            Map.of("mode", "not_returned", "max_unaccounted_pct", 20, "min_units", 30, "close_after_days", 7), "e", "i", true);

    static Instant at(String local) {
        return LocalDateTime.parse(local).atZone(ZONE).toInstant();
    }

    static Movement issue(String worker, String product, long quantity, String status, String when) {
        return new Movement(worker, AREA, product, Kind.ISSUE, status, quantity, at(when));
    }

    static Movement giveBack(String worker, String product, long quantity, String when) {
        return new Movement(worker, AREA, product, Kind.RETURN, null, quantity, at(when));
    }

    static Given gave(String worker, String product, int round, long quantity, String first, String last) {
        return new Given(worker, AREA, product, round, quantity, at(first), at(last));
    }

    static List<Finding> run(Rule rule, List<Movement> moved, List<Given> given) {
        return LoadMismatchCheck.evaluate(moved, given, DAY, rule, "CMP-1", ZONE);
    }

    @Test
    void balancedStockAndStockInTheBagDuringARoundAreQuiet() {
        List<Movement> moved = List.of(issue("W-1", "SPAQ1", 170, "ACCEPTED", "2026-06-10T08:00"));
        List<Given> given = List.of(gave("W-1", "SPAQ1", 3, 154, "2026-06-11T09:00", "2026-06-12T17:00"));
        assertThat(run(MORE, moved, given)).isEmpty();
        assertThat(run(LEFT, moved, given)).isEmpty(); // round 3 is still running on 12 June
    }

    @Test
    void givingOutTenMoreThanFivePercentIsFlaggedAndNineIsNot() {
        List<Movement> moved = List.of(issue("W-1", "SPAQ1", 100, "ACCEPTED", "2026-06-10T08:00"));
        assertThat(run(MORE, moved, List.of(gave("W-1", "SPAQ1", 3, 109, "2026-06-11T09:00", "2026-06-12T17:00")))).isEmpty();
        List<Finding> found = run(MORE, moved, List.of(gave("W-1", "SPAQ1", 3, 110, "2026-06-11T09:00", "2026-06-12T17:00")));
        assertThat(found).singleElement().satisfies(f -> {
            assertThat(f.measured()).isEqualByComparingTo("10.0");
            assertThat(f.threshold()).isEqualByComparingTo("5");
            assertThat(f.day()).isEqualTo(DAY);
            assertThat(f.eventAt()).isEqualTo(at("2026-06-12T17:00"));
            assertThat(f.evidence()).containsEntry("product", "SPAQ1").containsEntry("received_accepted", 100L)
                    .containsEntry("given_out", 110L).containsEntry("returned", 0L).containsEntry("gap_units", 10L)
                    .containsEntry("never_issued", false).containsEntry("in_transit_covers_gap", false);
        });
    }

    @Test
    void bothLimitsMustBePassedSoSmallAndLargeWorkersAreJudgedFairly() {
        // 10 packs over 1,000 is 1%: under the share. 6 over 50 is 12%: under the packs.
        assertThat(run(MORE, List.of(issue("W-1", "SPAQ1", 1000, "ACCEPTED", "2026-06-10T08:00")),
                List.of(gave("W-1", "SPAQ1", 3, 1010, "2026-06-11T09:00", "2026-06-12T17:00")))).isEmpty();
        assertThat(run(MORE, List.of(issue("W-1", "SPAQ1", 50, "ACCEPTED", "2026-06-10T08:00")),
                List.of(gave("W-1", "SPAQ1", 3, 56, "2026-06-11T09:00", "2026-06-12T17:00")))).isEmpty();
    }

    @Test
    void returnsCountAsStockThatWentOut() {
        List<Movement> moved = List.of(issue("W-1", "SPAQ1", 400, "ACCEPTED", "2026-06-10T08:00"), giveBack("W-1", "SPAQ1", 11, "2026-06-12T18:00"));
        List<Finding> found = run(MORE, moved, List.of(gave("W-1", "SPAQ1", 3, 425, "2026-06-11T09:00", "2026-06-12T17:00")));
        assertThat(found).singleElement().satisfies(f -> {
            assertThat(f.evidence()).containsEntry("gap_units", 36L).containsEntry("returned", 11L);
            assertThat(f.eventAt()).isEqualTo(at("2026-06-12T18:00"));
        });
    }

    @Test
    void aProductThatWasNeverIssuedIsFlaggedWhateverTheAmount() {
        List<Movement> moved = List.of(issue("W-1", "SPAQ1", 200, "ACCEPTED", "2026-06-10T08:00"));
        List<Given> given = List.of(gave("W-1", "SPAQ1", 3, 150, "2026-06-11T09:00", "2026-06-12T17:00"),
                gave("W-1", "SPAQ2", 3, 6, "2026-06-11T10:00", "2026-06-12T16:00"));
        assertThat(run(MORE, moved, given)).singleElement().satisfies(f -> {
            assertThat(f.measured()).isEqualByComparingTo("100.0");
            assertThat(f.evidence()).containsEntry("product", "SPAQ2").containsEntry("never_issued", true).containsEntry("gap_units", 6L);
        });
    }

    @Test
    void stockNotYetAcceptedIsNotCountedButTheFlagSaysItCoversTheGap() {
        List<Movement> moved = List.of(issue("W-1", "SPAQ1", 400, "ACCEPTED", "2026-06-10T08:00"),
                issue("W-1", "SPAQ1", 100, "IN_TRANSIT", "2026-06-11T08:00"), issue("W-1", "SPAQ1", 50, "REJECTED", "2026-06-11T08:30"));
        List<Finding> found = run(MORE, moved, List.of(gave("W-1", "SPAQ1", 3, 450, "2026-06-11T09:00", "2026-06-12T17:00")));
        assertThat(found).singleElement().satisfies(f -> assertThat(f.evidence()).containsEntry("in_transit", 100L)
                .containsEntry("rejected", 50L).containsEntry("in_transit_covers_gap", true)
                .containsEntry("last_issue_at", at("2026-06-11T08:30").toString()));
    }

    @Test
    void oneFlagPerWorkerShowsTheWorstProductAndHowManyWentOver() {
        List<Movement> moved = List.of(issue("W-1", "SPAQ1", 100, "ACCEPTED", "2026-06-10T08:00"),
                issue("W-1", "SPAQ2", 100, "ACCEPTED", "2026-06-10T08:00"));
        List<Given> given = List.of(gave("W-1", "SPAQ1", 3, 120, "2026-06-11T09:00", "2026-06-12T17:00"),
                gave("W-1", "SPAQ2", 3, 140, "2026-06-11T09:00", "2026-06-12T17:00"));
        assertThat(run(MORE, moved, given)).singleElement().satisfies(f -> {
            assertThat(f.measured()).isEqualByComparingTo("40.0");
            assertThat(f.evidence()).containsEntry("product", "SPAQ2").containsEntry("products_over_limit", 2);
        });
    }

    @Test
    void stockLeftWhenTheNextRoundStartedIsFlaggedOnceDatedTheDayTheRoundClosed() {
        // Round 2 ended on 21 May. Round 3 stock came on 8 June and round 3 started on 11 June.
        List<Movement> moved = List.of(issue("W-1", "SPAQ1", 300, "ACCEPTED", "2026-05-12T08:00"),
                giveBack("W-1", "SPAQ1", 10, "2026-05-25T10:00"), issue("W-1", "SPAQ1", 250, "ACCEPTED", "2026-06-08T08:00"));
        List<Given> given = List.of(gave("W-1", "SPAQ1", 2, 200, "2026-05-14T09:00", "2026-05-21T17:00"),
                gave("W-1", "SPAQ1", 3, 120, "2026-06-11T09:00", "2026-06-12T17:00"));
        List<Finding> found = run(LEFT, moved, given);
        assertThat(found).singleElement().satisfies(f -> {
            assertThat(f.measured()).isEqualByComparingTo("30.0"); // 300 - 200 - 10 = 90 of 300
            assertThat(f.day()).isEqualTo(LocalDate.of(2026, 5, 28));
            assertThat(f.eventAt()).isEqualTo(at("2026-05-28T17:00"));
            assertThat(f.evidence()).containsEntry("round", 2).containsEntry("received_accepted", 300L).containsEntry("given_out", 200L)
                    .containsEntry("returned", 10L).containsEntry("gap_units", 90L).containsEntry("round_closed_by", "no_delivery_since");
        });
    }

    @Test
    void aRoundClosesWhenTheNextStartsSoonerThanTheWait() {
        List<Movement> moved = List.of(issue("W-1", "SPAQ1", 300, "ACCEPTED", "2026-06-01T08:00"), issue("W-1", "SPAQ1", 300, "ACCEPTED", "2026-06-09T08:00"));
        List<Given> given = List.of(gave("W-1", "SPAQ1", 2, 200, "2026-06-02T09:00", "2026-06-07T17:00"),
                gave("W-1", "SPAQ1", 3, 50, "2026-06-10T09:00", "2026-06-12T17:00"));
        assertThat(run(LEFT, moved, given)).singleElement().satisfies(f -> {
            assertThat(f.day()).isEqualTo(LocalDate.of(2026, 6, 10));
            assertThat(f.evidence()).containsEntry("round_closed_by", "next_round_started").containsEntry("received_accepted", 300L);
        });
    }

    @Test
    void leftoverUnderTwentyPercentOrThirtyPacksIsQuiet() {
        List<Given> given = List.of(gave("W-1", "SPAQ1", 2, 160, "2026-05-14T09:00", "2026-05-21T17:00"));
        assertThat(run(LEFT, List.of(issue("W-1", "SPAQ1", 200, "ACCEPTED", "2026-05-12T08:00")), given)).isEmpty(); // 40 is 20%
        assertThat(run(LEFT, List.of(issue("W-1", "SPAQ1", 100, "ACCEPTED", "2026-05-12T08:00")),
                List.of(gave("W-1", "SPAQ1", 2, 71, "2026-05-14T09:00", "2026-05-21T17:00")))).isEmpty(); // 29 packs
        assertThat(run(LEFT, List.of(issue("W-1", "SPAQ1", 201, "ACCEPTED", "2026-05-12T08:00")), given)).hasSize(1);
    }

    @Test
    void aWorkerWhoReceivedStockAndGaveNoneOutIsFlaggedAfterTheWait() {
        List<Movement> moved = List.of(issue("W-1", "SPAQ1", 120, "ACCEPTED", "2026-06-01T08:00"));
        assertThat(run(LEFT, moved, List.of())).singleElement().satisfies(f -> {
            assertThat(f.measured()).isEqualByComparingTo("100.0");
            assertThat(f.evidence()).containsEntry("round", 0).containsEntry("round_closed_by", "nothing_given_since_issue");
        });
        assertThat(run(LEFT, List.of(issue("W-1", "SPAQ1", 120, "ACCEPTED", "2026-06-08T08:00")), List.of())).isEmpty();
    }

    @Test
    void eachFlagShowsTheMedianShareOfTheFlaggedWorkersInItsBlock() {
        List<Movement> moved = new ArrayList<>();
        List<Given> given = new ArrayList<>();
        int[] over = {20, 30, 50};
        for (int i = 0; i < over.length; i++) {
            moved.add(issue("W-" + i, "SPAQ1", 100, "ACCEPTED", "2026-06-10T08:00"));
            given.add(gave("W-" + i, "SPAQ1", 3, 100 + over[i], "2026-06-11T09:00", "2026-06-12T17:00"));
        }
        assertThat(run(MORE, moved, given)).hasSize(3)
                .allSatisfy(f -> assertThat(f.evidence().get("block_flagged_median_pct")).isEqualTo(new java.math.BigDecimal("30.0")));
    }

    @Test
    void nothingIsCheckedBeforeTheDayIsOver() {
        List<Movement> moved = List.of(issue("W-1", "SPAQ1", 100, "ACCEPTED", "2026-06-10T08:00"));
        List<Given> given = List.of(gave("W-1", "SPAQ1", 3, 200, "2026-06-11T09:00", "2026-06-12T17:00"));
        LoadMismatchCheck check = new LoadMismatchCheck(() -> moved, () -> given, () -> at("2026-06-12T23:59"), () -> DAY);
        assertThat(check.run(List.of(), MORE, "CMP-1", ZONE)).isEmpty();
        LoadMismatchCheck later = new LoadMismatchCheck(() -> moved, () -> given, () -> at("2026-06-13T00:00"), () -> DAY);
        assertThat(later.run(List.of(), MORE, "CMP-1", ZONE)).hasSize(1);
    }

    @Test
    void aWorkerWhoReceivedNothingAtAllIsFlaggedOnce() {
        List<Given> given = List.of(gave("W-1", "SPAQ1", 3, 4, "2026-06-12T09:00", "2026-06-12T17:00"));
        assertThat(run(MORE, List.of(), given)).singleElement().satisfies(f -> {
            assertThat(f.evidence()).containsEntry("never_issued", true).containsEntry("last_issue_at", null)
                    .containsEntry("last_given_at", at("2026-06-12T17:00").toString());
            assertThat(f.eventAt()).isEqualTo(at("2026-06-12T17:00"));
        });
    }

    @Test
    void stockThatIsOnItsWayOrWasRejectedDoesNotCountAsNeverIssued() {
        List<Given> six = List.of(gave("W-1", "SPAQ1", 3, 6, "2026-06-12T09:00", "2026-06-12T17:00"));
        assertThat(run(MORE, List.of(issue("W-1", "SPAQ1", 50, "IN_TRANSIT", "2026-06-11T08:00")), six)).isEmpty(); // under 10 packs
        assertThat(run(MORE, List.of(issue("W-1", "SPAQ1", 50, "REJECTED", "2026-06-11T08:00")), List.of())).isEmpty(); // nothing given out
        List<Movement> halfRejected = List.of(issue("W-1", "SPAQ1", 40, "ACCEPTED", "2026-06-10T08:00"),
                issue("W-1", "SPAQ1", 40, "REJECTED", "2026-06-10T09:00"));
        assertThat(run(MORE, halfRejected, List.of(gave("W-1", "SPAQ1", 3, 60, "2026-06-12T09:00", "2026-06-12T17:00"))))
                .singleElement().satisfies(f -> assertThat(f.evidence()).containsEntry("never_issued", false));
    }

    @Test
    void stockOnItsWayCoversTheGapUpToTheLastPack() {
        List<Movement> moved = List.of(issue("W-1", "SPAQ1", 400, "ACCEPTED", "2026-06-10T08:00"),
                issue("W-1", "SPAQ1", 100, "IN_TRANSIT", "2026-06-11T08:00"));
        for (int packs : new int[] {500, 501}) {
            assertThat(run(MORE, moved, List.of(gave("W-1", "SPAQ1", 3, packs, "2026-06-11T09:00", "2026-06-12T17:00"))))
                    .singleElement().satisfies(f -> assertThat(f.evidence()).containsEntry("in_transit_covers_gap", packs == 500));
        }
    }

    @Test
    void theTimesAndTheAreaOnTheFlagBelongToTheProductInIt() {
        List<Movement> moved = List.of(issue("W-1", "SPAQ1", 100, "ACCEPTED", "2026-06-10T08:00"),
                giveBack("W-1", "SPAQ1", 1, "2026-06-12T11:00"), issue("W-1", "SPAQ2", 100, "ACCEPTED", "2026-06-12T20:00"));
        List<Given> given = List.of(gave("W-1", "SPAQ1", 3, 150, "2026-06-11T09:00", "2026-06-12T10:00"),
                new Given("W-1", "d1/b1/v2/", "SPAQ2", 3, 5, at("2026-06-12T18:00"), at("2026-06-12T19:00")));
        assertThat(run(MORE, moved, given)).singleElement().satisfies(f -> {
            assertThat(f.evidence()).containsEntry("product", "SPAQ1").containsEntry("last_issue_at", at("2026-06-10T08:00").toString())
                    .containsEntry("last_given_at", at("2026-06-12T10:00").toString());
            assertThat(f.eventAt()).isEqualTo(at("2026-06-12T11:00")); // the return, the last thing that happened to SPAQ1
            assertThat(f.areaPath()).isEqualTo("d1/b1/v2/"); // where the worker was last
        });
    }

    @Test
    void afterARoundTheProductWithTheMostLeftIsShownAndLaterStockIsLeftOut() {
        List<Movement> moved = List.of(issue("W-1", "SPAQ1", 200, "ACCEPTED", "2026-05-12T08:00"),
                issue("W-1", "SPAQ2", 200, "ACCEPTED", "2026-05-12T08:00"), issue("W-1", "SPAQ1", 500, "ACCEPTED", "2026-05-24T08:00"));
        List<Given> given = List.of(gave("W-1", "SPAQ1", 2, 60, "2026-05-14T09:00", "2026-05-21T17:00"),
                gave("W-1", "SPAQ2", 2, 140, "2026-05-14T09:00", "2026-05-21T17:00"));
        assertThat(run(LEFT, moved, given)).singleElement().satisfies(f -> {
            assertThat(f.measured()).isEqualByComparingTo("70.0");
            assertThat(f.evidence()).containsEntry("product", "SPAQ1").containsEntry("received_accepted", 200L)
                    .containsEntry("products_over_limit", 2);
        });
    }

    @Test
    void withoutADeliveryTheWaitCountsFromTheLastIssueNotFromAReturn() {
        List<Movement> moved = List.of(issue("W-1", "SPAQ1", 120, "ACCEPTED", "2026-06-01T08:00"), giveBack("W-1", "SPAQ1", 5, "2026-06-07T08:00"));
        assertThat(run(LEFT, moved, List.of())).singleElement().satisfies(f -> {
            assertThat(f.eventAt()).isEqualTo(at("2026-06-08T08:00"));
            assertThat(f.areaPath()).isEqualTo(AREA);
        });
        assertThat(run(LEFT, List.of(giveBack("W-1", "SPAQ1", 50, "2026-06-01T08:00")), List.of())).isEmpty(); // never received any
    }

    @Test
    void returningMoreThanWasReceivedIsFlaggedWithoutAnyDelivery() {
        List<Movement> moved = List.of(issue("W-1", "SPAQ1", 100, "ACCEPTED", "2026-06-10T08:00"), giveBack("W-1", "SPAQ1", 115, "2026-06-12T09:00"));
        assertThat(run(MORE, moved, List.of())).singleElement().satisfies(f -> {
            assertThat(f.measured()).isEqualByComparingTo("15.0");
            assertThat(f.eventAt()).isEqualTo(at("2026-06-12T09:00"));
            assertThat(f.evidence()).containsEntry("last_given_at", null);
        });
    }

    @Test
    void stockReturnedAfterTheRoundClosedDoesNotTakeTheFlagAway() {
        List<Movement> moved = List.of(issue("W-1", "SPAQ1", 300, "ACCEPTED", "2026-05-12T08:00"), giveBack("W-1", "SPAQ1", 100, "2026-05-29T08:00"));
        assertThat(run(LEFT, moved, List.of(gave("W-1", "SPAQ1", 2, 200, "2026-05-14T09:00", "2026-05-21T17:00")))).singleElement()
                .satisfies(f -> assertThat(f.evidence()).containsEntry("gap_units", 100L).containsEntry("returned", 0L));
    }

    static Movement giveBack(String worker, String product, long quantity, String status, String when) {
        return new Movement(worker, AREA, product, Kind.RETURN, status, quantity, at(when));
    }

    @Test
    void aReturnCountsOnlyOnceTheStoreConfirmedIt() {
        // 300 received, 200 given out, 90 handed back. The store has not confirmed the return, so 100 are missing, not 10.
        List<Given> given = List.of(gave("W-1", "SPAQ1", 2, 200, "2026-05-14T09:00", "2026-05-21T17:00"));
        List<Movement> open = List.of(issue("W-1", "SPAQ1", 300, "ACCEPTED", "2026-05-12T08:00"),
                giveBack("W-1", "SPAQ1", 90, "IN_TRANSIT", "2026-05-25T10:00"));
        assertThat(run(LEFT, open, given)).singleElement().satisfies(f -> assertThat(f.evidence())
                .containsEntry("returned", 0L).containsEntry("return_unconfirmed", 90L).containsEntry("gap_units", 100L));
        List<Movement> confirmed = List.of(issue("W-1", "SPAQ1", 300, "ACCEPTED", "2026-05-12T08:00"),
                giveBack("W-1", "SPAQ1", 90, "ACCEPTED", "2026-05-25T10:00"));
        assertThat(run(LEFT, confirmed, given)).isEmpty();
    }

    @Test
    void aReturnTheStoreRefusedStaysWithTheWorkerAndCountsNowhere() {
        List<Movement> moved = List.of(issue("W-1", "SPAQ1", 100, "ACCEPTED", "2026-06-10T08:00"),
                giveBack("W-1", "SPAQ1", 40, "REJECTED", "2026-06-12T18:00"));
        // 80 given out + a refused return of 40 is not "more than received".
        assertThat(run(MORE, moved, List.of(gave("W-1", "SPAQ1", 3, 80, "2026-06-11T09:00", "2026-06-12T17:00")))).isEmpty();
    }
}
