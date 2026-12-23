package org.egov.fieldwatch.checks;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import org.egov.fieldwatch.TestSettings;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.engine.CampaignDay;
import org.egov.fieldwatch.engine.CoverageSource;
import org.junit.jupiter.api.Test;

class CoverageGapCheckTest {
    private static final Rule RULE = new Rule("R-SKIP-01", 3, "coverage_gap", "t", "medium",
            Map.of("max_uncovered_pct", 20, "round_days", 5, "household_round_days", 10), "", "", true);
    private static final LocalDate DAY = LocalDate.of(2026, 1, 15);
    private static final ZoneId ZONE = ZoneId.of("Asia/Kolkata");
    private static final Instant DAY_END = Instant.parse("2026-01-15T18:30:00Z");

    private static Finding check(int roundDay, int target, int visited) {
        return CoverageGapCheck.check(new AreaCoverage("d1/b1/a1/", false, roundDay, target, visited), RULE, "c1", DAY, DAY_END);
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
        return CoverageGapCheck.check(new AreaCoverage("d1/b1/a1/", true, roundDay, 1000, visited), RULE, "c1", DAY, DAY_END);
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
        assertThat(check(5, 0, 0)).isNull();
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
        CoverageSource source = mock(CoverageSource.class);
        CampaignDay day = mock(CampaignDay.class);
        var properties = new FieldWatchProperties("", ZONE, "aa", "c1", DAY, List.of(), List.of(), 0, 0, "");
        CoverageGapCheck check = new CoverageGapCheck(source, day, properties, TestSettings.TUNING);

        when(day.now()).thenReturn(DAY_END.plus(TestSettings.TUNING.coverage().timeToSync()).minusSeconds(1));
        assertThat(check.run(List.of(), RULE, "c1", ZONE)).isEmpty();
        verifyNoInteractions(source);

        when(source.areas()).thenReturn(List.of(new AreaCoverage("d1/b1/a1/", false, 2, 1000, 100), new AreaCoverage("d1/b1/a2/", false, 2, 1000, 400)));
        when(day.now()).thenReturn(DAY_END.plus(TestSettings.TUNING.coverage().timeToSync()));
        assertThat(check.run(List.of(), RULE, "c1", ZONE)).extracting(Finding::areaPath).containsExactly("d1/b1/a1/");
    }
}
