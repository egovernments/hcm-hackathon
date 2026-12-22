package org.egov.calendar.service;

import org.egov.calendar.domain.SourceKind;
import org.egov.calendar.domain.Stage;
import org.egov.calendar.repository.ClashRuleRepository;
import org.egov.calendar.service.match.MatchEngine;
import org.egov.calendar.service.match.MatchEngine.Match;
import org.egov.calendar.service.match.MatchEngine.Place;
import org.egov.calendar.service.match.MatchEngine.Side;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;

/** Every expected number below is taken from the sheet "Flagged_overlap_cases". */
class MatchEngineTest {

    private static final Set<String> PAIRS = Set.of(ClashRuleRepository.pairKey("VITAMIN_A", "MEASLES_RUBELLA"));
    private static final MatchEngine.Settings SETTINGS = new MatchEngine.Settings(14, 60, 80);
    private static final LocalDate TODAY = LocalDate.of(2027, 1, 1);
    private static final Place SAME_AREA = new Place(1, 1, 1, 1, "District", false);

    private static LocalDate mar(int day) {
        return LocalDate.of(2027, 3, day);
    }

    private static Side side(String name, Stage stage, SourceKind source, LocalDate first, LocalDate last, String... interventions) {
        return new Side(name, "Org " + name, null, source, stage, first, last, List.of(interventions));
    }

    private static Side a(int first, int last, String... iv) {
        return side("Campaign A", Stage.PLANNED, SourceKind.HCM, mar(first), mar(last), iv);
    }

    private static Side b(int first, int last, String... iv) {
        return side("Campaign B", Stage.PLANNED, SourceKind.HCM, mar(first), mar(last), iv);
    }

    private static Match run(Side a, Side b, Place place) {
        return MatchEngine.evaluate(a, b, place, PAIRS, SETTINGS, TODAY);
    }

    @Test
    void percentagesSheetExample() {
        // A 10-14 Mar, B 12-14 Mar: 3 of 5 days, dates 18 of 30, match score 88%
        Match m = run(a(10, 14, "VITAMIN_A"), b(12, 14, "MEASLES_RUBELLA"), SAME_AREA);
        assertThat(m.placePoints()).isEqualTo(40);
        assertThat(m.datesPoints()).isEqualTo(18);
        assertThat(m.interventionPoints()).isEqualTo(30);
        assertThat(m.score()).isEqualTo(88);
        assertThat(m.strength()).isEqualTo(MatchEngine.Strength.STRONG);
        assertThat(m.datesMeet()).isEqualTo(MatchEngine.DatesMeet.ONE_INSIDE_OTHER);
    }

    @Test
    void scorePartsTable3() {
        // partly overlap 10-14 / 12-16: 83% same area, 63% one of two areas, 51% one of five (below the cut-off)
        assertThat(run(a(10, 14, "VITAMIN_A"), b(12, 16, "MEASLES_RUBELLA"), SAME_AREA).score()).isEqualTo(83);
        assertThat(run(a(10, 14, "VITAMIN_A"), b(12, 16, "MEASLES_RUBELLA"), new Place(1, 2, 2, 1, "District", false)).score()).isEqualTo(63);
        assertThat(run(a(10, 14, "VITAMIN_A"), b(12, 16, "MEASLES_RUBELLA"), new Place(1, 5, 5, 1, "District", false))).isNull();
        // no shared day, 6 days apart (10-14 / 20-24): dates 9, 79%
        Match apart = run(a(10, 14, "VITAMIN_A"), b(20, 24, "MEASLES_RUBELLA"), SAME_AREA);
        assertThat(apart.gapDays()).isEqualTo(6);
        assertThat(apart.datesPoints()).isEqualTo(9);
        assertThat(apart.score()).isEqualTo(79);
        assertThat(apart.strength()).isEqualTo(MatchEngine.Strength.GOOD);
        // same dates exactly: 100%
        assertThat(run(a(10, 14, "VITAMIN_A"), b(10, 14, "MEASLES_RUBELLA"), SAME_AREA).score()).isEqualTo(100);
    }

    @Test
    void matchScoreByGap() {
        // gap 1 -> 84%, gap 14 -> 71%, gap 15 -> no flag
        assertThat(run(a(10, 14, "VITAMIN_A"), b(15, 16, "MEASLES_RUBELLA"), SAME_AREA).score()).isEqualTo(84);
        assertThat(run(a(1, 1, "VITAMIN_A"), b(15, 16, "MEASLES_RUBELLA"), SAME_AREA).score()).isEqualTo(71);
        assertThat(run(a(1, 1, "VITAMIN_A"), b(16, 17, "MEASLES_RUBELLA"), SAME_AREA)).isNull();
    }

    @Test
    void interventionsTable2() {
        // A: vitamin A and deworming, B: measles-rubella -> 2 of 3 pair up -> 20 points
        Match m = run(a(10, 14, "VITAMIN_A", "DEWORMING"), b(10, 14, "MEASLES_RUBELLA"), SAME_AREA);
        assertThat(m.interventionPoints()).isEqualTo(20);
        assertThat(m.shareA().interventionsPct()).isEqualTo(50);
        assertThat(m.shareB().interventionsPct()).isEqualTo(100);
        // nothing pairs up -> no flag
        assertThat(run(a(10, 14, "VITAMIN_A"), b(10, 14, "POLIO"), SAME_AREA)).isNull();
    }

    @Test
    void sameInterventionIsFlaggedToo() {
        Match m = run(a(10, 14, "MEASLES_RUBELLA"), b(12, 16, "MEASLES_RUBELLA"), SAME_AREA);
        assertThat(m.kindOfPair()).isEqualTo(MatchEngine.KindOfPair.SAME_INTERVENTION);
        assertThat(m.suggestion().get(0)).startsWith("Both campaigns deliver the same intervention in the same area on the same days (3 days: 12 Mar to 14 Mar 2027)");
        assertThat(m.type()).isEqualTo("SAME_INTERVENTION");
    }

    @Test
    void bothSettledWithNoSharedDayRaiseNothing() {
        Side confirmedA = side("A", Stage.CONFIRMED, SourceKind.HCM, mar(10), mar(14), "VITAMIN_A");
        Side confirmedB = side("B", Stage.CONFIRMED, SourceKind.HCM, mar(16), mar(18), "MEASLES_RUBELLA");
        assertThat(run(confirmedA, confirmedB, SAME_AREA)).isNull();
        // but with a shared day they are flagged, as a heads-up with no change suggested
        Match overlap = run(confirmedA, side("B", Stage.CONFIRMED, SourceKind.HCM, mar(12), mar(18), "MEASLES_RUBELLA"), SAME_AREA);
        assertThat(overlap.room()).isEqualTo(MatchEngine.Room.NEITHER);
    }

    @Test
    void roundsAndCompletedCampaignsAreNotCompared() {
        Side r1 = new Side("SMC", "MoH", "smc-2027", SourceKind.HCM, Stage.PLANNED, mar(1), mar(5), List.of("SMC"));
        Side r2 = new Side("SMC round 2", "MoH", "smc-2027", SourceKind.HCM, Stage.PLANNED, mar(3), mar(9), List.of("SMC"));
        assertThat(run(r1, r2, SAME_AREA)).isNull();
        Side sameName = new Side("smc", "moh", null, SourceKind.HCM, Stage.PLANNED, mar(3), mar(9), List.of("SMC"));
        assertThat(run(r1, sameName, SAME_AREA)).isNull();
        // a campaign that has ended is history
        assertThat(MatchEngine.evaluate(a(10, 14, "VITAMIN_A"), b(10, 14, "MEASLES_RUBELLA"), SAME_AREA, PAIRS, SETTINGS,
                LocalDate.of(2027, 3, 20))).isNull();
    }

    @Test
    void flaggedCasesRow1() {
        // HCM Planned vs HCM Planned, partly overlap, combinable, same areas: 83% Strong, "60% of your campaign's days overlap"
        Match m = run(a(10, 14, "VITAMIN_A"), b(12, 16, "MEASLES_RUBELLA"), SAME_AREA);
        assertThat(m.messageFor(m.shareA())).containsExactly("Strong match (83%)", "60% of your campaign's days overlap",
                "100% of your areas are shared", "100% of your interventions can go with theirs");
        assertThat(m.room()).isEqualTo(MatchEngine.Room.EITHER);
        assertThat(m.suggestion()).containsExactly(
                "These two campaigns are in the same area on the same days (3 days: 12 Mar to 14 Mar 2027). They can go together.",
                "Your dates overlap, so you may like to ask the other team if you can share visits on those days.",
                "Both campaigns are still being planned (they start on 10 Mar 2027 and 12 Mar 2027), so either team can change. You may like to agree on dates and areas together. You can do this in HCM.",
                "Both campaigns are in HCM. A co-delivery template in HCM Console may help you set them up as one.");
    }

    @Test
    void lessSettledCampaignHasMoreRoomAndOngoingKeepsItsDates() {
        Side planned = side("Vitamin A round", Stage.PLANNED, SourceKind.PAPER, mar(10), mar(14), "VITAMIN_A");
        Side ongoing = side("MR catch-up", Stage.PLANNED, SourceKind.OTHER_PLATFORM, mar(1), mar(20), "MEASLES_RUBELLA");
        Match m = MatchEngine.evaluate(planned, ongoing, SAME_AREA, PAIRS, SETTINGS, mar(5));
        assertThat(m.stageB()).isEqualTo(Stage.ONGOING);
        assertThat(m.room()).isEqualTo(MatchEngine.Room.CAMPAIGN_A);
        assertThat(m.suggestion()).contains(
                "Vitamin A round is still being planned and starts on 10 Mar 2027, so it can change more easily. If you both agree, you may like to update its dates or areas to match. You can do this in the calendar.",
                "MR catch-up is ongoing and started on 1 Mar 2027, so its dates stay the same.");
        assertThat(m.suggestion()).noneMatch(l -> l.contains("co-delivery"));
    }

    @Test
    void differentSourcesSayWhereEachCanChange() {
        Side hcm = side("A", Stage.PLANNED, SourceKind.HCM, mar(10), mar(14), "VITAMIN_A");
        Side dhis2 = side("B", Stage.PLANNED, SourceKind.OTHER_PLATFORM, mar(12), mar(16), "MEASLES_RUBELLA");
        assertThat(run(hcm, dhis2, SAME_AREA).suggestion()).anyMatch(l -> l.endsWith(
                "A can be changed in HCM and B in its own platform."));
    }

    @Test
    void calculationIsSpelledOut() {
        assertThat(run(a(10, 14, "VITAMIN_A"), b(12, 16, "MEASLES_RUBELLA"), SAME_AREA).calculation())
                .isEqualTo("Place 40 x 1/1 = 40. Dates 30 x 3/7 = 12.86. Intervention 30 x 2/2 = 30. (40+12.86+30) / 100 = 83%.");
    }
}
