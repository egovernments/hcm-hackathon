package org.egov.fieldwatch.checks;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;
import org.egov.fieldwatch.checks.Condition.Op;
import org.egov.fieldwatch.checks.Measure.Step;
import org.egov.fieldwatch.checks.signals.WorkerDeliveries;
import org.junit.jupiter.api.Test;

/** The one class that runs every rule, with a made-up signal that returns the readings of the test. */
class RuleRunnerTest {
    private static final LocalDate DAY = LocalDate.of(2026, 1, 15);
    private static final Instant NOON = Instant.parse("2026-01-15T12:00:00Z");

    private static Signal signal(List<Reading> readings) {
        return new Signal() {
            @Override
            public SignalInfo info() {
                return SignalInfo.builder().code("made_up").subject(Subject.WORKER).build();
            }

            @Override
            public List<Reading> read(SignalInput input) {
                return readings;
            }

            @Override
            public Map<String, Object> compare(Hit hit, List<Hit> all) {
                return Map.of("readings_over", hit.readings(), "flags", all.size());
            }
        };
    }

    private static Reading reading(String worker, Map<String, Measure> metrics) {
        return Reading.builder().workerRef(worker).areaPath("d1/b1/").day(DAY).at(NOON).metrics(metrics).evidence(Map.of("own", 1)).build();
    }

    private static Condition condition(String metric, Op op, double limit) {
        return new Condition(metric, op, BigDecimal.valueOf(limit), null);
    }

    private static Rule rule(Condition... when) {
        return Rule.builder().id("R-TEST-01").version(1).signal("made_up").severity("low").when(Arrays.asList(when)).build();
    }

    private static List<Finding> run(Rule rule, Reading... readings) {
        return new RuleRunner(List.of(signal(List.of(readings)))).run(rule, new RunContext(List.of(), "c1", NOON, DAY, ZoneOffset.UTC));
    }

    @Test
    void everyConditionHasToHoldAndEachWayOfComparingStopsAtItsLimit() {
        Reading ten = reading("W-1", Map.of("a", Measure.of(10), "b", Measure.of(5)));
        assertThat(run(rule(condition("a", Op.GT, 10)), ten)).isEmpty();
        assertThat(run(rule(condition("a", Op.GTE, 10)), ten)).hasSize(1);
        assertThat(run(rule(condition("a", Op.LT, 10)), ten)).isEmpty();
        assertThat(run(rule(condition("a", Op.LTE, 10)), ten)).hasSize(1);
        assertThat(run(rule(condition("a", Op.GT, 9), condition("b", Op.GT, 5)), ten)).isEmpty();
        assertThat(run(rule(condition("a", Op.GT, 9), condition("missing", Op.GT, 0)), ten)).isEmpty();
    }

    private static Reading in(String area, String worker, Map<String, Measure> metrics) {
        return Reading.builder().workerRef(worker).areaPath(area).day(DAY).at(NOON).metrics(metrics).build();
    }

    @Test
    void anAreaWithItsOwnLimitUsesItAndTheRestOfTheStateKeepsTheRules() {
        Rule rule = rule(condition("a", Op.GT, 10), condition("b", Op.GT, 5)).toBuilder()
                .areaLimits(List.of(new AreaLimit("d2/", 1, BigDecimal.valueOf(8), 0, "c0"), new AreaLimit("d2/b9/", 1, BigDecimal.valueOf(6), 0, null))).build();
        Map<String, Measure> sevenB = Map.of("a", Measure.of(12), "b", Measure.of(7));
        List<Finding> found = run(rule, in("d1/b1/", "W-1", sevenB), in("d2/b1/", "W-2", sevenB), in("d2/b9/", "W-3", sevenB));
        assertThat(found).extracting(Finding::workerRef).as("d2 has 8, but its block b9 has 6").containsExactlyInAnyOrder("W-1", "W-3");
        Finding own = found.stream().filter(f -> f.workerRef().equals("W-3")).findFirst().orElseThrow();
        assertThat(own.evidence()).containsEntry("area_limit", true);
        assertThat(own.values()).as("every condition's number, for later learning").containsEntry("a", BigDecimal.valueOf(12)).containsEntry("b", BigDecimal.valueOf(7));
        assertThat(found.stream().filter(f -> f.workerRef().equals("W-1")).findFirst().orElseThrow().evidence()).doesNotContainKey("area_limit");
    }

    @Test
    void oneInSoManyCasesUnderAnAreasOwnLimitIsStillCheckedAndAlwaysTheSameOne() {
        Rule rule = rule(condition("a", Op.GT, 10)).toBuilder().areaLimits(List.of(new AreaLimit("d2/", 0, BigDecimal.valueOf(20), 4, "c0"))).build();
        Reading[] readings = new Reading[200];
        for (int i = 0; i < readings.length; i++) readings[i] = in("d2/b1/", "W-" + i, Map.of("a", Measure.of(15)));
        List<Finding> found = run(rule, readings);
        assertThat(found).allSatisfy(f -> assertThat(f.evidence()).containsEntry("spot_check", true)).allSatisfy(f -> assertThat(f.threshold()).isEqualByComparingTo("10"));
        assertThat(found.size()).isBetween(30, 70);
        assertThat(run(rule, readings)).extracting(Finding::workerRef).isEqualTo(found.stream().map(Finding::workerRef).toList());
        Rule never = rule.toBuilder().areaLimits(List.of(new AreaLimit("d2/", 0, BigDecimal.valueOf(20), 0, "c0"))).build();
        assertThat(run(never, readings)).isEmpty();
    }

    @Test
    void aFlagTellsWhatIsUsualForTheOthersNearbyWhenEveryWorkerIsRead() {
        Delivery one = new Delivery("W-1", "d1/b1/a1/", NOON, NOON);
        List<Delivery> all = new ArrayList<>(Collections.nCopies(9, one));
        for (int worker = 2; worker <= 6; worker++) all.addAll(Collections.nCopies(worker, new Delivery("W-" + worker, "d1/b1/a2/", NOON, NOON)));
        all.addAll(Collections.nCopies(8, new Delivery("W-7", "d2/b2/a2/", NOON, NOON))); // another district
        Rule rule = rule(condition("deliveries", Op.GT, 8)).toBuilder().signal("worker_deliveries").build();
        RuleRunner runner = new RuleRunner(List.of(new WorkerDeliveries()));
        assertThat(runner.run(rule, new RunContext(all, "c1", NOON, DAY, ZoneOffset.UTC)).get(0).evidence())
                .containsEntry("others_usual", BigDecimal.valueOf(4)).containsEntry("others_compared", 5);
        all.removeIf(d -> d.workerRef().equals("W-6"));
        assertThat(runner.run(rule, new RunContext(all, "c1", NOON, DAY, ZoneOffset.UTC)).get(0).evidence()).doesNotContainKey("others_usual");
        // This signal does not say that it reads everyone, so its readings are no fair comparison.
        assertThat(run(rule(condition("a", Op.GT, 5)), Stream.of("W-1", "W-2", "W-3", "W-4", "W-5", "W-6", "W-7")
                .map(w -> reading(w, Map.of("a", Measure.of(10)))).toArray(Reading[]::new)).get(0).evidence()).doesNotContainKey("others_usual");
    }

    @Test
    void aRuleWithoutAConditionFlagsNobody() {
        assertThat(run(rule(), reading("W-1", Map.of("a", Measure.of(10))))).isEmpty();
    }

    @Test
    void aGroupOfReasonsToSkipCountsOnlyWhenAllOfItHolds() {
        Rule rule = rule(condition("a", Op.GT, 5)).toBuilder()
                .skipWhen(List.of(List.of(condition("b", Op.GT, 1), condition("c", Op.GT, 1)), List.of(condition("d", Op.GT, 1)))).build();
        Measure ten = Measure.of(10), none = Measure.of(0);
        assertThat(run(rule, reading("W-1", Map.of("a", ten, "b", ten, "c", none, "d", none)))).hasSize(1);
        assertThat(run(rule, reading("W-1", Map.of("a", ten, "b", ten, "c", ten, "d", none)))).isEmpty();
        assertThat(run(rule, reading("W-1", Map.of("a", ten, "b", none, "c", none, "d", ten)))).isEmpty();
    }

    @Test
    void theWorstReadingOfAWorkerBecomesTheirOneFlag() {
        Reading small = reading("W-1", Map.of("a", Measure.of(7))), big = reading("W-1", Map.of("a", Measure.of(9))), other = reading("W-2", Map.of("a", Measure.of(8)));
        assertThat(run(rule(condition("a", Op.GT, 5)), small, big, other)).extracting(f -> f.workerRef() + " " + f.measured()).containsExactly("W-1 9", "W-2 8");
        assertThat(run(rule(condition("a", Op.LT, 50)), small, big)).singleElement().satisfies(f -> assertThat(f.measured()).isEqualByComparingTo("7"));
        assertThat(run(rule(condition("a", Op.GT, 5)), small, big)).singleElement()
                .satisfies(f -> assertThat(f.evidence()).containsOnly(Map.entry("own", 1), Map.entry("readings_over", 2), Map.entry("flags", 1)));
    }

    @Test
    void aConditionForAreasSaysNothingAboutWorkers() {
        Reading area = Reading.builder().areaPath("d1/b2/").day(DAY).at(NOON).metrics(Map.of("a", Measure.of(5))).build();
        Rule rule = rule(new Condition("a", Op.GTE, BigDecimal.valueOf(3), Subject.WORKER), new Condition("a", Op.GTE, BigDecimal.valueOf(5), Subject.AREA));
        assertThat(run(rule, reading("W-1", Map.of("a", Measure.of(4))), area)).extracting(Finding::threshold)
                .containsExactly(BigDecimal.valueOf(3), BigDecimal.valueOf(5));
        assertThat(run(rule, reading("W-1", Map.of("a", Measure.of(2))))).isEmpty();
    }

    @Test
    void aCountIsDatedByTheItemThatBrokeTheLimit() {
        List<Step> steps = List.of(new Step(NOON, "d1/b1/"), new Step(NOON.plusSeconds(60), "d1/b2/"), new Step(NOON.plusSeconds(120), "d1/b3/"));
        Reading three = reading("W-1", Map.of("a", Measure.count(steps, Map.of("shown", true))));
        assertThat(run(rule(condition("a", Op.GT, 1)), three)).singleElement().satisfies(f -> {
            assertThat(f.eventAt()).isEqualTo(NOON.plusSeconds(60));
            assertThat(f.areaPath()).isEqualTo("d1/b2/");
            assertThat(f.measured()).isEqualByComparingTo("3");
            assertThat(f.evidence()).containsEntry("shown", true).containsEntry("own", 1);
        });
        assertThat(run(rule(condition("a", Op.GTE, 1)), three)).singleElement().satisfies(f -> assertThat(f.eventAt()).isEqualTo(NOON));
        assertThat(run(rule(condition("a", Op.GT, 1.5)), three)).singleElement().satisfies(f -> assertThat(f.areaPath()).isEqualTo("d1/b2/"));
        assertThat(run(rule(condition("a", Op.LT, 9)), three)).singleElement().satisfies(f -> assertThat(f.areaPath()).isEqualTo("d1/b3/"));
    }

    @Test
    void twoSignalsMayNotShareAName() {
        assertThatThrownBy(() -> new RuleRunner(List.of(signal(List.of()), signal(List.of())))).hasMessage("Two signals are named made_up");
    }
}
