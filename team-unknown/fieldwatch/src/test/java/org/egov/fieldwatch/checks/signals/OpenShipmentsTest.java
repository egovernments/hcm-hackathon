package org.egov.fieldwatch.checks.signals;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import org.egov.fieldwatch.TestRules;
import org.egov.fieldwatch.checks.Condition;
import org.egov.fieldwatch.checks.Finding;
import org.egov.fieldwatch.checks.Rule;
import org.egov.fieldwatch.engine.StockSource;
import org.egov.fieldwatch.engine.StockSource.Given;
import org.egov.fieldwatch.engine.StockSource.Kind;
import org.egov.fieldwatch.engine.StockSource.Movement;
import org.egov.fieldwatch.engine.StockSource.Route;
import org.egov.fieldwatch.engine.StockSource.Shipment;
import org.junit.jupiter.api.Test;

/**
 * Shipments nobody confirmed, with made-up workers and stores. The campaign day is 12 June, in India time, so the day ends at
 * midnight between 12 and 13 June. The routes are the ones seen in real campaigns: to a worker, back to a store, between stores.
 */
class OpenShipmentsTest {
    private static final ZoneId ZONE = ZoneId.of("Asia/Kolkata");
    private static final LocalDate DAY = LocalDate.of(2026, 6, 12);
    private static final String AREA = "d1/b1/v1/";
    private static final Rule RULE = TestRules.real("R-LOAD-03");

    static Instant at(String local) {
        return LocalDateTime.parse(local).atZone(ZONE).toInstant();
    }

    static Shipment toWorker(String worker, String product, long quantity, String sent) {
        return new Shipment(Route.TO_WORKER, worker, AREA, product, quantity, at(sent));
    }

    static List<Finding> run(List<Shipment> open) {
        return run(open, List.of(), List.of());
    }

    static List<Finding> run(List<Shipment> open, List<Movement> moved, List<Given> given) {
        return run(RULE, open, moved, given, at("2026-06-13T00:00"));
    }

    static List<Finding> run(Rule rule, List<Shipment> open, List<Movement> moved, List<Given> given, Instant now) {
        StockSource source = mock(StockSource.class);
        when(source.openShipments()).thenReturn(open);
        when(source.movements()).thenReturn(moved);
        when(source.given()).thenReturn(given);
        return TestRules.run(new OpenShipments(source), rule, "CMP-1", List.of(), now, DAY, ZONE);
    }

    @Test
    void stockSentToAWorkerExactlyThreeDaysBeforeTheEndOfTheDayIsFlaggedAndAMinuteLaterIsNot() {
        assertThat(run(List.of(toWorker("W-1", "SPAQ1", 50, "2026-06-10T00:01")))).isEmpty();
        assertThat(run(List.of(toWorker("W-1", "SPAQ1", 50, "2026-06-10T00:00")))).singleElement().satisfies(f -> {
            assertThat(f.workerRef()).isEqualTo("W-1");
            assertThat(f.measured()).isEqualByComparingTo("3.0");
            assertThat(f.threshold()).isEqualByComparingTo("3");
            assertThat(f.day()).isEqualTo(DAY);
            assertThat(f.eventAt()).isEqualTo(at("2026-06-13T00:00"));
            assertThat(f.evidence()).containsEntry("open_to_worker", 1L).containsEntry("open_units", 50L)
                    .containsEntry("oldest_sent_at", at("2026-06-10T00:00").toString());
        });
    }

    @Test
    void aWorkerWithSeveralOpenShipmentsGetsOneFlagDatedByTheOldest() {
        List<Finding> found = run(List.of(toWorker("W-1", "SPAQ1", 50, "2026-05-12T08:00"), toWorker("W-1", "SPAQ2", 30, "2026-06-01T08:00"),
                new Shipment(Route.RETURN_TO_STORE, "W-1", AREA, "SPAQ1", 12, at("2026-05-25T10:00"))));
        assertThat(found).singleElement().satisfies(f -> {
            assertThat(f.day()).isEqualTo(LocalDate.of(2026, 5, 15));
            assertThat(f.evidence()).containsEntry("open_to_worker", 2L).containsEntry("open_returns", 1L).containsEntry("open_units", 92L)
                    .containsEntry("products", 2L);
        });
    }

    @Test
    void aReturnTheStoreNeverConfirmedIsFlaggedForTheWorkerWhoSentIt() {
        assertThat(run(List.of(new Shipment(Route.RETURN_TO_STORE, "W-2", AREA, "SPAQ1", 20, at("2026-06-05T10:00"))))).singleElement()
                .satisfies(f -> {
                    assertThat(f.workerRef()).isEqualTo("W-2");
                    assertThat(f.evidence()).containsEntry("open_returns", 1L).containsEntry("open_to_worker", 0L);
                });
    }

    @Test
    void aShipmentBetweenStoresWaitsSevenDaysAndIsFlaggedForTheReceivingArea() {
        Shipment sixDays = new Shipment(Route.BETWEEN_STORES, null, "d1/b2/", "NET", 5000, at("2026-06-07T00:00"));
        assertThat(run(List.of(sixDays))).isEmpty();
        Shipment sevenDays = new Shipment(Route.BETWEEN_STORES, null, "d1/b2/", "NET", 5000, at("2026-06-06T00:00"));
        assertThat(run(List.of(sevenDays, new Shipment(Route.BETWEEN_STORES, null, "d1/b2/", "AZT", 40, at("2026-06-01T00:00")))))
                .singleElement().satisfies(f -> {
                    assertThat(f.workerRef()).isNull();
                    assertThat(f.areaPath()).isEqualTo("d1/b2/");
                    assertThat(f.threshold()).isEqualByComparingTo("7");
                    assertThat(f.evidence()).containsEntry("open_between_stores", 2L).containsEntry("open_units", 5040L)
                            .doesNotContainKey("later_accepted_same_product");
                });
    }

    @Test
    void theFlagSaysWhetherTheWorkerWentOnToAcceptOrGiveOutTheSameProduct() {
        Shipment open = toWorker("W-1", "SPAQ1", 50, "2026-06-01T08:00");
        List<Movement> moved = List.of(new Movement("W-1", AREA, "SPAQ1", Kind.ISSUE, "ACCEPTED", 60, at("2026-06-05T08:00")));
        List<Given> given = List.of(new Given("W-1", AREA, "SPAQ1", 3, 40, at("2026-06-02T09:00"), at("2026-06-06T17:00")));
        assertThat(run(List.of(open), moved, given)).singleElement().satisfies(f -> assertThat(f.evidence())
                .containsEntry("later_accepted_same_product", true).containsEntry("gave_out_same_product_after", true));
        assertThat(run(List.of(open))).singleElement().satisfies(f -> assertThat(f.evidence())
                .containsEntry("later_accepted_same_product", false).containsEntry("gave_out_same_product_after", false));
    }

    @Test
    void eachFlagShowsTheMedianDaysOpenOfTheFlaggedInItsBlock() {
        List<Finding> found = run(List.of(toWorker("W-1", "SPAQ1", 5, "2026-06-09T00:00"), toWorker("W-2", "SPAQ1", 5, "2026-06-03T00:00"),
                toWorker("W-3", "SPAQ1", 5, "2026-06-01T00:00")));
        assertThat(found).hasSize(3).allSatisfy(f -> assertThat(f.evidence().get("block_flagged_median_days")).isEqualTo(new BigDecimal("10.0")));
    }

    @Test
    void fewerUnitsThanTheLimitAreQuiet() {
        List<Condition> when = new ArrayList<>(RULE.when());
        when.add(new Condition("open_units", Condition.Op.GTE, BigDecimal.TEN, null));
        Rule tenUnits = RULE.toBuilder().when(when).build();
        Instant now = at("2026-06-13T00:00");
        assertThat(run(tenUnits, List.of(toWorker("W-1", "SPAQ1", 9, "2026-06-01T08:00")), List.of(), List.of(), now)).isEmpty();
        assertThat(run(tenUnits, List.of(toWorker("W-1", "SPAQ1", 10, "2026-06-01T08:00")), List.of(), List.of(), now)).hasSize(1);
    }

    @Test
    void nothingIsCheckedBeforeTheDayIsOver() {
        List<Shipment> open = List.of(toWorker("W-1", "SPAQ1", 50, "2026-06-01T08:00"));
        assertThat(run(RULE, open, List.of(), List.of(), at("2026-06-12T23:59"))).isEmpty();
        assertThat(run(RULE, open, List.of(), List.of(), at("2026-06-13T00:00"))).hasSize(1);
    }
}
