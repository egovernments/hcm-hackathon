package org.egov.fieldwatch.checks.signals;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.verifyNoInteractions;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.egov.fieldwatch.TestRules;
import org.egov.fieldwatch.TestSignals;
import org.egov.fieldwatch.checks.Finding;
import org.egov.fieldwatch.engine.HcmDatabase;
import org.junit.jupiter.api.Test;

class AreaCoveragesTest {
    private static final LocalDate DAY = LocalDate.of(2026, 1, 15);
    private static final ZoneId ZONE = ZoneId.of("Asia/Kolkata");
    private static final Instant DAY_END = Instant.parse("2026-01-15T18:30:00Z");

    private static final Instant SYNCED = DAY_END.plus(Duration.ofHours(12));

    private static List<Finding> run(HcmDatabase hcm, Instant now) {
        return TestRules.run(TestSignals.on(hcm, "area_coverage"), TestRules.real("R-SKIP-01"), "c1", List.of(), now, DAY, ZONE);
    }

    /** Null when the area gets no flag. */
    private static Finding check(boolean households, int roundDay, int target, int visited) {
        return run(areas(households, roundDay, target, visited), SYNCED).stream().findFirst().orElse(null);
    }

    private static Finding check(int roundDay, int target, int visited) {
        return check(false, roundDay, target, visited);
    }

    /** Areas a1, a2 and so on with the same target, and the visits of each. */
    private static HcmDatabase areas(boolean households, int roundDay, int target, int... visited) {
        List<String> targets = new ArrayList<>(), visits = new ArrayList<>();
        for (int i = 1; i <= visited.length; i++) {
            targets.add("{\"area\": \"d1/b1/a%d/\", \"households\": %b, \"target\": %d}".formatted(i, households, target));
            if (visited[i - 1] > 0) visits.add("{\"area\": \"d1/b1/a%d/\", \"visited\": %d}".formatted(i, visited[i - 1]));
        }
        return TestSignals.giving(List.of(), List.of("{\"days_ago\": " + (roundDay - 1) + "}"), targets, visits);
    }

    @Test
    void twentyPercentIsQuietAndTwentyOneIsFlagged() {
        assertThat(check(5, 1000, 800)).isNull();
        assertThat(check(5, 1000, 791)).isNull(); // 20.9%
        assertThat(check(5, 1000, 790).measured()).isEqualByComparingTo("21");
    }

    @Test
    void onlyTheShareOfTheRoundThatHasPassedIsExpected() {
        assertThat(check(2, 1000, 320)).isNull(); // 400 expected after two of five days
        Finding finding = check(2, 1000, 316);
        assertThat(finding.measured()).isEqualByComparingTo("21");
        assertThat(finding.evidence()).containsExactlyInAnyOrderEntriesOf(Map.of(
                "children_target", 1000, "children_expected", 400, "children_visited", 316, "round_day", 2, "uncovered_pct", 21));
    }

    private static Finding bednets(int roundDay, int visited) {
        return check(true, roundDay, 1000, visited);
    }

    @Test
    void aBednetAreaIsJudgedOnlyWhenTheRoundIsOverAndCountsHouseholds() {
        assertThat(bednets(9, 0)).isNull(); // the team may still be in another area
        assertThat(bednets(10, 800)).isNull();
        assertThat(bednets(10, 790).evidence()).containsExactlyInAnyOrderEntriesOf(Map.of(
                "households_target", 1000, "households_expected", 1000, "households_visited", 790, "round_day", 10, "uncovered_pct", 21));
    }

    @Test
    void aLongRoundNeverExpectsMoreThanTheTarget() {
        assertThat(check(9, 1000, 800)).isNull();
        assertThat(check(9, 1000, 0).evidence()).containsEntry("children_expected", 1000);
    }

    @Test
    void moreChildrenThanPlannedOrNoTargetIsNotAGap() {
        assertThat(check(5, 1000, 1400)).isNull();
        assertThat(run(TestSignals.giving(List.of(), List.of("{\"days_ago\": 4}"), List.of(), List.of()), SYNCED)).isEmpty();
    }

    @Test
    void theFlagIsAboutTheAreaAndNamesNoWorker() {
        Finding finding = check(2, 1000, 0);
        assertThat(finding.workerRef()).isNull();
        assertThat(finding.fingerprint()).isEqualTo("R-SKIP-01|c1|d1/b1/a1/|2026-01-15");
        assertThat(finding.eventAt()).isEqualTo(DAY_END);
        assertThat(finding.measured()).isEqualByComparingTo("100");
    }

    @Test
    void waitsUntilPhonesHadTimeToSync() {
        HcmDatabase hcm = areas(false, 2, 1000, 100, 400);
        assertThat(run(hcm, SYNCED.minusSeconds(1))).isEmpty();
        verifyNoInteractions(hcm);
        assertThat(run(hcm, SYNCED)).extracting(Finding::areaPath).containsExactly("d1/b1/a1/");
    }
}
