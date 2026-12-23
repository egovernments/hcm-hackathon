package org.egov.fieldwatch.checks;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.egov.fieldwatch.checks.Visit.Medicine;
import org.egov.fieldwatch.checks.Visit.Result;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.yaml.snakeyaml.Yaml;

/** Each test is one case from the agreed list. The campaign day is 15 January, India time. */
class DuplicateCheckTest {
    static final ZoneId ZONE = ZoneId.of("Asia/Kolkata");
    static final LocalDate DAY = LocalDate.of(2026, 1, 15);
    static final Rule RULE = new Rule("R-DUP-01", 2, "duplicate_beneficiary", "t", "low", Map.of("max_repeats", 0), "", "", false);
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

    List<Finding> run() {
        visits.sort(Comparator.comparing(Visit::occurredAt));
        return DuplicateCheck.find(visits, Instant.parse("2026-01-16T18:30:00Z"), RULE, "c1", DAY, ZONE);
    }

    void flagged(String worker, int count, String problem) {
        assertThat(run()).singleElement().satisfies(f -> {
            assertThat(f.workerRef()).isEqualTo(worker);
            assertThat(f.measured()).isEqualByComparingTo(String.valueOf(count));
            assertThat(f.evidence()).containsEntry(problem, count);
        });
    }

    @Test
    void oneWorkerRecordsAChildTwice() {
        given("A", "c1", TODAY + "10:00", 1, SPAQ1);
        given("A", "c1", TODAY + "11:00", 1, SPAQ1);
        flagged("A", 1, "same_dose_again");
        assertThat(run().get(0).evidence()).containsEntry("repeats_of_own_record", 1).containsEntry("repeats_of_another_worker", 0);
    }

    @Test
    void aDoseMarkedAsGivenAgainIsFine() {
        given("A", "c1", TODAY + "10:00", 1, SPAQ1);
        Instant at = LocalDateTime.parse(TODAY + "10:30").atZone(ZONE).toInstant();
        visits.add(new Visit("A", "c1", "c1", "d1/b1/a1/", Result.GIVEN, Set.of(SPAQ1), 1, 1, true, at, at));
        assertThat(run()).isEmpty();
    }

    @Test
    void theSecondOfTwoWorkersIsFlagged() {
        given("B", "c1", TODAY + "11:30", 1, SPAQ1);
        given("A", "c1", TODAY + "10:00", 1, SPAQ1);
        flagged("B", 1, "same_dose_again");
        assertThat(run().get(0).evidence()).containsEntry("repeats_of_another_worker", 1);
    }

    @Test
    void aDifferentMedicineIsFine() {
        given("A", "c1", TODAY + "10:00", 1, SPAQ1);
        given("B", "c1", TODAY + "11:00", 1, AZM);
        assertThat(run()).isEmpty();
    }

    @Test
    void differentChildrenAreFine() {
        given("A", "c1", TODAY + "10:00", 1, SPAQ1);
        given("A", "c2", TODAY + "10:01", 1, SPAQ1);
        assertThat(run()).isEmpty();
    }

    @Test
    void theNextDoseOnAnotherDayIsFine() {
        given("A", "c1", YESTERDAY + "10:00", 1, SPAQ1);
        given("A", "c1", TODAY + "10:00", 2, SPAQ1);
        assertThat(run()).isEmpty();
    }

    @Test
    void theSameDoseOnAnotherDayIsFlagged() {
        given("A", "c1", YESTERDAY + "10:00", 1, SPAQ1);
        given("B", "c1", TODAY + "10:00", 1, SPAQ1);
        flagged("B", 1, "same_dose_again");
    }

    @Test
    void theSameDoseOfTheNextRoundIsFine() {
        visit("A", "c1", YESTERDAY + "10:00", Result.GIVEN, 1, 1, SPAQ1);
        visit("A", "c1", TODAY + "10:00", Result.GIVEN, 2, 1, SPAQ1);
        assertThat(run()).isEmpty();
    }

    @Test
    void withoutADoseNumberOnlyTheSameDayCounts() {
        given("A", "c1", YESTERDAY + "10:00", null, SPAQ1);
        given("A", "c1", TODAY + "10:00", 1, SPAQ1);
        assertThat(run()).isEmpty();
        given("B", "c1", TODAY + "11:00", null, SPAQ1);
        flagged("B", 1, "same_dose_again");
    }

    @Test
    void aRepeatOnAnEarlierDayIsNotTodaysFlag() {
        given("A", "c1", YESTERDAY + "10:00", 1, SPAQ1);
        given("A", "c1", YESTERDAY + "11:00", 1, SPAQ1);
        assertThat(run()).isEmpty();
    }

    @Test
    void bothStrengthsOnTheSameDayAreFlagged() {
        given("A", "c1", TODAY + "10:00", 1, SPAQ1);
        given("B", "c1", TODAY + "11:00", 1, SPAQ2);
        flagged("B", 1, "two_strengths_same_day");
    }

    @Test
    void eachStrengthForADifferentChildIsFine() {
        given("A", "baby", TODAY + "10:00", 1, SPAQ1);
        given("A", "older-child", TODAY + "10:05", 1, SPAQ2);
        assertThat(run()).isEmpty();
    }

    @Test
    void bothStrengthsInOneRecordAreFlagged() {
        visit("A", "c1", TODAY + "10:00", Result.GIVEN, 1, 1, SPAQ1, SPAQ2);
        flagged("A", 1, "two_strengths_same_day");
    }

    @Test
    void goingBackAfterAbsentOrRefusedIsFine() {
        other("A", "c1", TODAY + "09:00", Result.ABSENT);
        other("A", "c1", TODAY + "10:00", Result.ABSENT);
        given("A", "c1", TODAY + "11:00", 1, SPAQ1);
        other("A", "c2", TODAY + "09:00", Result.REFUSED);
        given("B", "c2", TODAY + "11:00", 1, SPAQ1);
        assertThat(run()).isEmpty();
    }

    @Test
    void refusedOrReferredTwiceIsFlagged() {
        other("A", "c1", TODAY + "09:00", Result.REFUSED);
        other("A", "c1", TODAY + "10:00", Result.REFUSED);
        other("A", "c2", TODAY + "09:00", Result.REFERRED);
        other("A", "c2", TODAY + "10:00", Result.REFERRED);
        flagged("A", 2, "same_result_twice");
    }

    @Test
    void oneNotGivenRecordByTheSameWorkerAfterTheDoseIsFine() {
        given("A", "c1", TODAY + "09:00", 1, SPAQ1);
        other("A", "c1", TODAY + "10:00", Result.ABSENT);
        assertThat(run()).isEmpty();
        other("A", "c1", TODAY + "11:00", Result.REFUSED);
        flagged("A", 1, "not_given_after_given");
    }

    @Test
    void anotherWorkerMarkingAGivenChildAsNotGivenIsFlagged() {
        int n = 0;
        for (Result result : List.of(Result.ABSENT, Result.REFUSED, Result.REFERRED)) {
            given("A", "c" + ++n, TODAY + "09:00", 1, SPAQ1);
            other("B", "c" + n, TODAY + "10:00", result);
        }
        flagged("B", 3, "not_given_after_given");
    }

    @Test
    void twoWorkersMarkingTheSameResultIsFlagged() {
        int n = 0;
        for (Result result : List.of(Result.ABSENT, Result.REFUSED, Result.REFERRED)) {
            other("A", "c" + ++n, TODAY + "09:00", result);
            other("B", "c" + n, TODAY + "10:00", result);
        }
        flagged("B", 3, "same_result_twice");
    }

    @Test
    void aChildRegisteredTwiceIsOneChild() {
        Instant at = LocalDateTime.parse(TODAY + "09:00").atZone(ZONE).toInstant(), later = at.plusSeconds(3600);
        visits.add(new Visit("A", "child", "ravi", "d1/b1/a1/", Result.GIVEN, Set.of(SPAQ1), 1, 1, false, at, at));
        visits.add(new Visit("B", "child", "rave", "d1/b1/a1/", Result.GIVEN, Set.of(SPAQ1), 1, 1, false, later, later));
        flagged("B", 1, "possible_double_registrations");
    }

    @Test
    void absentBeforeAndAfterTheDoseIsFine() {
        other("A", "c1", TODAY + "08:00", Result.ABSENT);
        given("A", "c1", TODAY + "09:00", 1, SPAQ1);
        other("A", "c1", TODAY + "10:00", Result.ABSENT);
        assertThat(run()).isEmpty();
    }

    @Test
    void absentForTheNextDoseIsFine() {
        given("A", "c1", YESTERDAY + "09:00", 1, SPAQ1);
        visit("A", "c1", TODAY + "10:00", Result.ABSENT, 1, 2);
        assertThat(run()).isEmpty();
    }

    @Test
    void givenAfterAReferralOnTheSameDayIsFlagged() {
        other("A", "c1", TODAY + "09:00", Result.REFERRED);
        given("B", "c1", TODAY + "10:00", 1, SPAQ1);
        other("A", "c2", YESTERDAY + "09:00", Result.REFERRED);
        given("B", "c2", TODAY + "10:00", 1, SPAQ1);
        flagged("B", 1, "given_after_referral");
    }

    @Test
    void aRecordThatHasNotReachedTheServerIsNotUsed() {
        given("A", "c1", TODAY + "10:00", 1, SPAQ1);
        Instant made = LocalDateTime.parse(TODAY + "11:00").atZone(ZONE).toInstant(), arrived = made.plusSeconds(3600);
        visits.add(new Visit("B", "c1", "c1", "d1/b1/a1/", Result.GIVEN, Set.of(SPAQ1), 1, 1, false, made, arrived));
        assertThat(DuplicateCheck.find(visits, arrived.minusSeconds(1), RULE, "c1", DAY, ZONE)).isEmpty();
        assertThat(DuplicateCheck.find(visits, arrived, RULE, "c1", DAY, ZONE)).hasSize(1);
    }

    @Test
    void oneFlagPerWorkerWithCountsOnly() {
        for (int i = 0; i < 5; i++) {
            given("A", "child-" + i, TODAY + "09:0" + i, 1, SPAQ1);
            given("B", "child-" + i, TODAY + "10:0" + i, 1, SPAQ1);
        }
        assertThat(run()).singleElement().satisfies(f -> {
            assertThat(f.workerRef()).isEqualTo("B");
            assertThat(f.measured()).isEqualByComparingTo("5");
            assertThat(f.threshold()).isEqualByComparingTo("0");
            assertThat(f.eventAt()).isEqualTo(LocalDateTime.parse(TODAY + "10:00").atZone(ZONE).toInstant());
            assertThat(f.evidence()).containsEntry("beneficiaries_affected", 5);
            assertThat(f.evidence().toString()).doesNotContain("child-");
        });
    }

    @Test
    void oneRepeatIsEnoughAndTwentyAreStillOneFlag() throws Exception {
        Rule rule;
        try (var in = new ClassPathResource("rules.yaml").getInputStream()) {
            var mapper = new ObjectMapper()
                    .setPropertyNamingStrategy(PropertyNamingStrategies.SNAKE_CASE);
            rule = Arrays.stream(mapper.convertValue(new Yaml().load(in), Rule[].class))
                    .filter(r -> r.check().equals("duplicate_beneficiary")).findFirst().orElseThrow();
        }
        Instant dayOver = Instant.parse("2026-01-15T18:30:00Z");
        given("A", "once", TODAY + "08:00", 1, SPAQ1);
        assertThat(DuplicateCheck.find(visits, dayOver, rule, "c1", DAY, ZONE)).as("no repeat").isEmpty();
        for (int i = 1; i <= 20; i++) {
            given("A", "c" + i, TODAY + "09:%02d".formatted(i), 1, SPAQ1);
            given("B", "c" + i, TODAY + "10:%02d".formatted(i), 1, SPAQ1);
            BigDecimal repeats = BigDecimal.valueOf(i);
            assertThat(DuplicateCheck.find(visits, dayOver, rule, "c1", DAY, ZONE)).as(i + " repeats").singleElement()
                    .satisfies(f -> assertThat(f.measured()).isEqualByComparingTo(repeats));
        }
        assertThat(rule.explanation()).startsWith("{measured} repeat(s) in one day");
    }

    @Test
    void withAHigherLimitTheFlagStartsAtTheRecordThatPassedIt() {
        Rule two = new Rule("R-DUP-01", 2, "duplicate_beneficiary", "t", "low", Map.of("max_repeats", 2), "", "", false);
        Instant dayOver = Instant.parse("2026-01-15T18:30:00Z");
        for (String[] childAndTime : new String[][] {{"c3", "12:00"}, {"c2", "11:00"}, {"c1", "10:00"}}) {
            given("A", childAndTime[0], TODAY + "08:00", 1, SPAQ1);
            if (childAndTime[0].equals("c1")) assertThat(DuplicateCheck.find(visits, dayOver, two, "c1", DAY, ZONE)).as("two repeats").isEmpty();
            given("B", childAndTime[0], TODAY + childAndTime[1], 1, SPAQ1);
        }
        assertThat(DuplicateCheck.find(visits, dayOver, two, "c1", DAY, ZONE)).singleElement()
                .satisfies(f -> assertThat(f.eventAt()).isEqualTo(LocalDateTime.parse(TODAY + "12:00").atZone(ZONE).toInstant()));
    }

    @Test
    void medicinesOnARecordWithoutADoseGivenAreNotADose() {
        given("A", "c1", TODAY + "09:00", 1, SPAQ1);
        visit("A", "c1", TODAY + "10:00", Result.REFUSED, 1, 1, SPAQ1, SPAQ2);
        visit("A", "c2", TODAY + "09:00", Result.REFUSED, 1, 1, SPAQ1, SPAQ2);
        given("A", "c2", TODAY + "10:00", 1, SPAQ1);
        assertThat(run()).isEmpty();
    }

    @Test
    void theOtherStrengthForTheNextDoseIsNotTwoStrengthsInOneDay() {
        given("A", "c1", YESTERDAY + "09:00", 1, SPAQ1);
        given("A", "c1", TODAY + "09:00", 2, SPAQ2);
        assertThat(run()).isEmpty();
    }

    @Test
    void theSameResultOnTwoDaysOrForAnotherDoseIsFine() {
        other("A", "c1", YESTERDAY + "09:00", Result.REFUSED);
        other("B", "c1", TODAY + "09:00", Result.REFUSED);
        given("A", "c2", YESTERDAY + "09:00", 1, SPAQ1);
        visit("B", "c2", TODAY + "09:00", Result.ABSENT, 1, 2);
        visit("B", "c2", TODAY + "10:00", Result.REFUSED, 1, 2);
        assertThat(run()).isEmpty();
    }

    @Test
    void aMissingRoundOnOneRecordStillComparesTheDose() {
        visit("A", "c1", YESTERDAY + "09:00", Result.GIVEN, null, 1, SPAQ1);
        visit("B", "c1", TODAY + "09:00", Result.GIVEN, 1, 1, SPAQ1);
        visit("A", "c2", YESTERDAY + "09:00", Result.GIVEN, 1, 1, SPAQ1);
        visit("B", "c2", TODAY + "09:00", Result.GIVEN, null, 1, SPAQ1);
        visit("A", "c3", YESTERDAY + "09:00", Result.GIVEN, 1, null, SPAQ1);
        visit("B", "c3", TODAY + "09:00", Result.GIVEN, 1, 1, SPAQ1); // no dose number and another day: not a repeat
        flagged("B", 2, "same_dose_again");
        assertThat(run().get(0).evidence()).containsEntry("possible_double_registrations", 0);
    }
}
