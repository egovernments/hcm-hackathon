package org.egov.fieldwatch.checks.signals;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Set;
import java.util.function.BiConsumer;
import java.util.stream.Stream;
import org.egov.fieldwatch.TestRules;
import org.egov.fieldwatch.checks.Finding;
import org.egov.fieldwatch.checks.Rule;
import org.egov.fieldwatch.checks.Visit;
import org.egov.fieldwatch.checks.Visit.Medicine;
import org.egov.fieldwatch.checks.Visit.Result;
import org.egov.fieldwatch.engine.VisitSource;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/** Each test is one case from the agreed list. The campaign day is 15 January, India time. */
class ChildResultsTest {
    static final ZoneId ZONE = ZoneId.of("Asia/Kolkata");
    static final LocalDate DAY = LocalDate.of(2026, 1, 15);
    static final Rule RULE = TestRules.real("R-DUP-01"), STRENGTHS = TestRules.real("R-STRENGTH-01");
    static final String TODAY = "2026-01-15T", YESTERDAY = "2026-01-14T";
    static final Medicine SPAQ1 = new Medicine("spaq-1", "SPAQ"), SPAQ2 = new Medicine("spaq-2", "SPAQ"), AZM = new Medicine("azm", "azm");

    final List<Visit> visits = new ArrayList<>();

    @BeforeEach
    void none() {
        visits.clear();
    }

    void visit(String worker, String child, String time, Result result, Integer round, Integer dose, Medicine... medicines) {
        Instant at = LocalDateTime.parse(time).atZone(ZONE).toInstant();
        visits.add(new Visit(worker, child, child, "d1/b1/a1/", result, Set.of(medicines), round, dose, false, at, at));
    }

    void given(String worker, String child, String time, Integer dose, Medicine medicine) {
        visit(worker, child, time, Result.GIVEN, 1, dose, medicine);
    }

    void other(String worker, String child, String time, Result result) {
        visit(worker, child, time, result, 1, 1);
    }

    /** The flags of both rules. */
    List<Finding> run() {
        visits.sort(Comparator.comparing(Visit::occurredAt));
        return Stream.of(RULE, STRENGTHS).flatMap(rule -> run(rule, Instant.parse("2026-01-16T18:30:00Z")).stream()).toList();
    }

    List<Finding> run(Rule rule, Instant now) {
        VisitSource source = mock(VisitSource.class);
        when(source.visits()).thenReturn(visits);
        return TestRules.run(new ChildResults(source), rule, "c1", List.of(), now, DAY, ZONE);
    }

    void redose(String worker, String child, String time, Medicine medicine) {
        Instant at = LocalDateTime.parse(time).atZone(ZONE).toInstant();
        visits.add(new Visit(worker, child, child, "d1/b1/a1/", Result.GIVEN, Set.of(medicine), 1, null, true, at, at));
    }

    /** One flag, on the worker who made the later record. */
    void flagged(int count, String problem, String worker) {
        assertThat(run()).extracting(Finding::workerRef).containsExactly(worker);
        assertThat(run()).allSatisfy(f -> {
            assertThat(f.measured()).isEqualByComparingTo(String.valueOf(count));
            assertThat(f.evidence()).containsEntry(problem, count);
            assertThat(f.rule().id()).isEqualTo(problem.equals("two_strengths_same_cycle") ? "R-STRENGTH-01" : "R-DUP-01");
        });
    }

    /** Runs one case with one worker and again with two, on the same day and on another day of the cycle. */
    void everyWay(String problem, BiConsumer<String, String> first, BiConsumer<String, String> second) {
        for (String worker : List.of("A", "B")) {
            for (String day : List.of(TODAY, YESTERDAY)) {
                visits.clear();
                first.accept("A", day + "09:00");
                second.accept(worker, TODAY + "10:00");
                flagged(1, problem, worker);
                if (worker.equals("B")) assertThat(run().get(0).evidence()).containsEntry("other_worker_codes", List.of("A"));
                else assertThat(run().get(0).evidence()).containsEntry("other_workers_involved", 0).doesNotContainKey("other_worker_codes");
            }
        }
    }

    BiConsumer<String, String> given(Integer dose, Medicine medicine) {
        return (worker, time) -> given(worker, "c1", time, dose, medicine);
    }

    BiConsumer<String, String> other(Result result) {
        return (worker, time) -> other(worker, "c1", time, result);
    }

    BiConsumer<String, String> redose() {
        return (worker, time) -> redose(worker, "c1", time, SPAQ1);
    }

    @Test
    void aSecondDoseInTheCycleIsFlagged() {
        everyWay("same_dose_again", given(1, SPAQ1), given(1, SPAQ1));
        everyWay("same_dose_again", given(null, SPAQ1), given(1, SPAQ1));
        everyWay("other_dose_same_cycle", given(1, SPAQ1), given(2, SPAQ1));
        everyWay("two_strengths_same_cycle", given(1, SPAQ1), given(1, SPAQ2));
        everyWay("two_strengths_same_cycle", given(1, SPAQ1), given(2, SPAQ2));
        everyWay("other_medicine_same_cycle", given(1, SPAQ1), given(1, AZM));
    }

    @Test
    void anyOtherResultAfterADoseIsFlagged() {
        for (Result result : List.of(Result.REFUSED, Result.ABSENT, Result.REFERRED, Result.NOT_ELIGIBLE)) {
            everyWay("not_given_after_given", given(1, SPAQ1), other(result));
        }
    }

    @Test
    void aDoseAfterAnyOtherResultIsFlagged() {
        everyWay("given_after_referral", other(Result.REFERRED), given(1, SPAQ1));
        for (Result result : List.of(Result.REFUSED, Result.ABSENT, Result.NOT_ELIGIBLE)) {
            everyWay("given_after_not_given", other(result), given(1, SPAQ1));
        }
    }

    @Test
    void twoResultsWithoutADoseAreFlagged() {
        List<Result> results = List.of(Result.REFUSED, Result.ABSENT, Result.REFERRED, Result.NOT_ELIGIBLE);
        for (Result first : results) {
            for (Result second : results) {
                everyWay(first == second ? "same_result_twice" : "different_result", other(first), other(second));
            }
        }
    }

    @Test
    void oneRedoseAfterADoseIsFine() {
        for (String worker : List.of("A", "B")) {
            visits.clear();
            given("A", "c1", TODAY + "09:00", 1, SPAQ1);
            redose(worker, "c1", TODAY + "09:30", SPAQ1);
            assertThat(run()).isEmpty();
        }
    }

    @Test
    void aSecondRedoseAndAnythingAfterARedoseAreFlagged() {
        BiConsumer<String, String> doseAndRedose = (worker, time) -> {
            given(worker, "c1", time, 1, SPAQ1);
            redose(worker, "c1", time.replace(":00", ":05"), SPAQ1);
        };
        everyWay("redose_not_allowed", doseAndRedose, redose());
        everyWay("same_dose_again", doseAndRedose, given(1, SPAQ1));
        everyWay("not_given_after_given", doseAndRedose, other(Result.REFUSED));
    }

    @Test
    void aRedoseWithoutADoseBeforeItIsFlagged() {
        redose("A", "c1", TODAY + "09:00", SPAQ1);
        flagged(1, "redose_not_allowed", "A");
        everyWay("redose_not_allowed", other(Result.REFUSED), redose());
    }

    @Test
    void aRedoseWithTheOtherStrengthIsFlagged() {
        everyWay("two_strengths_same_cycle", given(1, SPAQ1), (worker, time) -> redose(worker, "c1", time, SPAQ2));
    }

    @Test
    void bothStrengthsInOneRecordAreFlagged() {
        visit("A", "c1", TODAY + "10:00", Result.GIVEN, 1, 1, SPAQ1, SPAQ2);
        flagged(1, "two_strengths_same_cycle", "A");
        assertThat(run().get(0).evidence()).containsEntry("repeats_of_own_record", 1);
    }

    @Test
    void aRedoseWithBothStrengthsIsFlagged() {
        Instant at = LocalDateTime.parse(TODAY + "10:00").atZone(ZONE).toInstant();
        visits.add(new Visit("A", "c1", "c1", "d1/b1/a1/", Result.GIVEN, Set.of(SPAQ1, SPAQ2), 1, null, true, at, at));
        flagged(1, "two_strengths_same_cycle", "A");
    }

    @Test
    void theOtherStrengthCountsMoreThanTheSameDoseAgain() {
        given("A", "c1", TODAY + "09:00", 1, SPAQ1);
        given("A", "c1", TODAY + "10:00", 1, SPAQ2);
        given("A", "c1", TODAY + "11:00", 1, SPAQ1);
        flagged(2, "two_strengths_same_cycle", "A");
    }

    @Test
    void repeatsAndTwoStrengthsAreTwoFlagsWithTheirOwnRecords() {
        for (String child : List.of("c1", "c2", "c3")) given("A", child, TODAY + "09:00", 1, SPAQ1);
        given("B", "c1", TODAY + "10:00", 1, SPAQ1);
        given("B", "c2", TODAY + "10:10", 1, SPAQ1);
        given("B", "c3", TODAY + "10:20", 1, SPAQ2);
        assertThat(run()).extracting(f -> f.rule().id(), Finding::workerRef, f -> f.measured().intValue(), f -> f.evidence().get("same_dose_again"),
                f -> f.evidence().get("two_strengths_same_cycle"), f -> f.evidence().get("beneficiaries_affected"), Finding::eventAt)
                .containsExactly(tuple("R-DUP-01", "B", 2, 2, null, 2, LocalDateTime.parse(TODAY + "10:00").atZone(ZONE).toInstant()),
                        tuple("R-STRENGTH-01", "B", 1, null, 1, 1, LocalDateTime.parse(TODAY + "10:20").atZone(ZONE).toInstant()));
    }

    @Test
    void anotherCycleIsFine() {
        visit("A", "c1", YESTERDAY + "10:00", Result.GIVEN, 1, 1, SPAQ1);
        visit("A", "c1", TODAY + "10:00", Result.GIVEN, 2, 1, SPAQ1);
        visit("A", "c2", YESTERDAY + "10:00", Result.REFERRED, 1, null);
        visit("B", "c2", TODAY + "10:00", Result.GIVEN, 2, 1, SPAQ1);
        visit("A", "older-now", YESTERDAY + "10:00", Result.GIVEN, 1, 1, SPAQ1);
        visit("A", "older-now", TODAY + "10:00", Result.GIVEN, 2, 1, SPAQ2);
        assertThat(run()).isEmpty();
    }

    @Test
    void withoutACycleNumberItIsTheSameCycle() {
        visit("A", "c1", YESTERDAY + "10:00", Result.NOT_ELIGIBLE, null, null);
        visit("B", "c1", TODAY + "10:00", Result.GIVEN, 1, 1, SPAQ1);
        flagged(1, "given_after_not_given", "B");
    }

    @Test
    void differentChildrenAreFine() {
        given("A", "c1", TODAY + "10:00", 1, SPAQ1);
        given("A", "c2", TODAY + "10:01", 1, SPAQ2);
        assertThat(run()).isEmpty();
    }

    @Test
    void aRepeatOnAnEarlierDayIsNotTodaysFlag() {
        given("A", "c1", YESTERDAY + "10:00", 1, SPAQ1);
        given("A", "c1", YESTERDAY + "11:00", 1, SPAQ1);
        assertThat(run()).isEmpty();
    }

    @Test
    void aChildRegisteredTwiceIsOneChild() {
        Instant at = LocalDateTime.parse(TODAY + "09:00").atZone(ZONE).toInstant(), later = at.plusSeconds(3600);
        visits.add(new Visit("A", "child", "ravi", "d1/b1/a1/", Result.GIVEN, Set.of(SPAQ1), 1, 1, false, at, at));
        visits.add(new Visit("B", "child", "rave", "d1/b1/a1/", Result.REFUSED, Set.of(), 1, 1, false, later, later));
        flagged(1, "possible_double_registrations", "B");
    }

    @Test
    void theEvidenceSaysWhoseRecordCameFirst() {
        given("A", "c1", TODAY + "09:00", 1, SPAQ1);
        given("B", "c1", TODAY + "10:00", 1, SPAQ1);
        given("C", "c1", TODAY + "11:00", 1, SPAQ1);
        given("A", "c2", TODAY + "09:00", 1, SPAQ1);
        given("A", "c2", TODAY + "12:00", 1, SPAQ1);
        assertThat(run()).extracting(Finding::workerRef, f -> f.measured().intValue(), f -> f.evidence().get("repeats_of_own_record"),
                f -> f.evidence().get("repeats_of_another_worker"), f -> f.evidence().get("other_workers_involved"))
                .containsExactlyInAnyOrder(tuple("A", 1, 1, 0, 0), tuple("B", 1, 0, 1, 1), tuple("C", 1, 0, 1, 1));
    }

    @Test
    void aRecordThatHasNotReachedTheServerIsNotUsed() {
        given("A", "c1", TODAY + "10:00", 1, SPAQ1);
        Instant made = LocalDateTime.parse(TODAY + "11:00").atZone(ZONE).toInstant(), arrived = made.plusSeconds(24 * 3600);
        visits.add(new Visit("B", "c1", "c1", "d1/b1/a1/", Result.GIVEN, Set.of(SPAQ1), 1, 1, false, made, arrived));
        assertThat(run(RULE, arrived.minusSeconds(1))).isEmpty();
        assertThat(run(RULE, arrived)).hasSize(1);
    }

    @Test
    void oneFlagForBothWorkersWithoutAnyChildId() {
        for (int i = 0; i < 5; i++) {
            given("A", "child-" + i, TODAY + "09:0" + i, 1, SPAQ1);
            given("B", "child-" + i, TODAY + "10:0" + i, 1, SPAQ1);
        }
        assertThat(run()).extracting(Finding::workerRef).containsExactly("B");
        assertThat(run()).allSatisfy(f -> {
            assertThat(f.measured()).isEqualByComparingTo("5");
            assertThat(f.threshold()).isEqualByComparingTo("0");
            assertThat(f.eventAt()).isEqualTo(LocalDateTime.parse(TODAY + "10:00").atZone(ZONE).toInstant());
            assertThat(f.evidence()).containsEntry("beneficiaries_affected", 5);
            assertThat(f.evidence().toString()).doesNotContain("child-");
        });
    }

    @Test
    void oneRepeatIsEnoughAndTwentyAreStillOneFlag() throws Exception {
        Instant dayOver = Instant.parse("2026-01-15T18:30:00Z");
        given("A", "once", TODAY + "08:00", 1, SPAQ1);
        assertThat(run(RULE, dayOver)).as("no repeat").isEmpty();
        for (int i = 1; i <= 20; i++) {
            given("A", "c" + i, TODAY + "09:%02d".formatted(i), 1, SPAQ1);
            given("B", "c" + i, TODAY + "10:%02d".formatted(i), 1, SPAQ1);
            BigDecimal repeats = BigDecimal.valueOf(i);
            assertThat(run(RULE, dayOver)).as(i + " repeats").hasSize(1)
                    .allSatisfy(f -> assertThat(f.measured()).isEqualByComparingTo(repeats));
        }
        assertThat(RULE.explanation()).startsWith("{measured} repeat(s) in one day");
    }

    @Test
    void withAHigherLimitTheFlagStartsAtTheRecordThatPassedIt() {
        Rule two = TestRules.withLimit(RULE, "repeats", 2);
        Instant dayOver = Instant.parse("2026-01-15T18:30:00Z");
        for (String[] childAndTime : new String[][] {{"c3", "12:00"}, {"c2", "11:00"}, {"c1", "10:00"}}) {
            given("A", childAndTime[0], TODAY + "08:00", 1, SPAQ1);
            if (childAndTime[0].equals("c1")) assertThat(run(two, dayOver)).as("two repeats").isEmpty();
            given("B", childAndTime[0], TODAY + childAndTime[1], 1, SPAQ1);
        }
        assertThat(run(two, dayOver)).hasSize(1)
                .allSatisfy(f -> assertThat(f.eventAt()).isEqualTo(LocalDateTime.parse(TODAY + "12:00").atZone(ZONE).toInstant()));
    }

    @Test
    void eachWorkerWithALaterRecordGetsTheirOwnFlag() {
        given("A", "c1", TODAY + "09:00", 1, SPAQ1);
        given("B", "c1", TODAY + "10:00", 1, SPAQ1);
        given("B", "c2", TODAY + "09:00", 1, SPAQ1);
        given("A", "c2", TODAY + "10:00", 1, SPAQ1);
        assertThat(run()).extracting(Finding::workerRef, f -> f.evidence().get("other_worker_codes"))
                .containsExactlyInAnyOrder(tuple("A", List.of("B")), tuple("B", List.of("A")));
    }

    @Test
    void theFlagNamesTheOtherWorkersWithTheMostRepeatsFirst() {
        for (int i = 0; i < 12; i++) given("W%02d".formatted(i), "c" + i, TODAY + "09:%02d".formatted(i), 1, SPAQ1);
        given("W11", "more", TODAY + "09:30", 1, SPAQ1);
        for (String child : List.of("c0", "c1", "c2", "c3", "c4", "c5", "c6", "c7", "c8", "c9", "c10", "c11", "more")) {
            given("B", child, TODAY + "12:00", 1, SPAQ1);
        }
        assertThat(run()).hasSize(1).allSatisfy(f -> assertThat(f.evidence()).containsEntry("other_workers_involved", 12)
                .containsEntry("other_worker_codes", List.of("W11", "W00", "W01", "W02", "W03", "W04", "W05", "W06", "W07", "W08")));
    }

    @Test
    void aWorkerOfAnotherBlockIsCountedButNotNamed() {
        Instant at = LocalDateTime.parse(TODAY + "09:00").atZone(ZONE).toInstant();
        visits.add(new Visit("A", "c1", "c1", "d1/b2/a7/", Result.GIVEN, Set.of(SPAQ1), 1, 1, false, at, at));
        visits.add(new Visit("C", "c2", "c2", "d1/b1/a2/", Result.GIVEN, Set.of(SPAQ1), 1, 1, false, at, at));
        given("B", "c1", TODAY + "10:00", 1, SPAQ1);
        given("B", "c2", TODAY + "10:01", 1, SPAQ1);
        assertThat(run()).hasSize(1).allSatisfy(f -> assertThat(f.evidence())
                .containsEntry("other_workers_involved", 2).containsEntry("other_worker_codes", List.of("C")));
    }
}
