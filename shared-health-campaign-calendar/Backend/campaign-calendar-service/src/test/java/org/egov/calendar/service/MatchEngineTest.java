package org.egov.calendar.service;

import org.egov.calendar.domain.SourceKind;
import org.egov.calendar.domain.Stage;
import org.egov.calendar.service.match.MatchEngine;
import org.egov.calendar.service.match.MatchEngine.DatesMeet;
import org.egov.calendar.service.match.MatchEngine.Place;
import org.egov.calendar.service.match.MatchEngine.Settings;
import org.egov.calendar.service.match.MatchEngine.Side;
import org.egov.calendar.service.match.MatchEngine.Strength;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;

import static org.assertj.core.api.Assertions.assertThat;

/** The numbers and words of Niharika's sheet "Hackathon Cases" (Engine rules, Score parts, Percentages, Flagged cases). */
class MatchEngineTest {

    private static final LocalDate TODAY = LocalDate.of(2027, 1, 1);
    private static final Settings DEFAULT = new Settings(14, 60, 80);
    private static final Place SAME_AREA = new Place(1, 1, 1, 1, "District", false);
    /** Both cover 4 districts and share 3: 40 x 3/4 = 30. */
    private static final Place THREE_OF_FOUR = new Place(3, 5, 4, 4, "District", false);
    /** Both cover 4 districts and share 2: 40 x 2/4 = 20. */
    private static final Place TWO_OF_FOUR = new Place(2, 6, 4, 4, "District", false);
    /** A covers a region of 5 districts, B one district inside it: 40 x 1/1 = 40. */
    private static final Place DISTRICT_IN_REGION = new Place(1, 5, 5, 1, "District", false);

    private static Side side(String name, String owner, String type, String first, String last, Stage stage, SourceKind source) {
        return new Side(name, owner, null, source, stage, LocalDate.parse(first), LocalDate.parse(last), type, type);
    }

    private static Side a(String type, String first, String last) {
        return side("Campaign A", "org:a", type, first, last, Stage.PLANNED, SourceKind.OTHER_PLATFORM);
    }

    private static Side b(String type, String first, String last) {
        return side("Campaign B", "org:b", type, first, last, Stage.PLANNED, SourceKind.OTHER_PLATFORM);
    }

    @Test
    void engineRuleSixExample_sameArea3Of5DaysSameType_is88() {
        var m = MatchEngine.evaluate(a("SMC", "2027-03-10", "2027-03-14"), b("SMC", "2027-03-12", "2027-03-14"), SAME_AREA, DEFAULT, TODAY);
        assertThat(m.score()).isEqualTo(88);
        assertThat(m.strength()).isEqualTo(Strength.STRONG);
        assertThat(m.datesMeet()).isEqualTo(DatesMeet.ONE_INSIDE_OTHER);
        assertThat(m.calculation()).isEqualTo("Place 40 x 1/1 = 40. Dates 30 x 3/5 = 18. Type 30 (same type). (40+18+30) / 100 = 88%.");
    }

    @Test
    void scorePartsTable_partlyOverlap() {
        Side a = a("SMC", "2027-03-10", "2027-03-14");
        Side b = b("SMC", "2027-03-12", "2027-03-16");
        assertThat(MatchEngine.evaluate(a, b, SAME_AREA, DEFAULT, TODAY).score()).isEqualTo(83);      // flagged case 1
        var m = MatchEngine.evaluate(a, b, THREE_OF_FOUR, DEFAULT, TODAY);                         // flagged case 2
        assertThat(m.score()).isEqualTo(73);
        assertThat(m.strength()).isEqualTo(Strength.GOOD);
        assertThat(m.calculation()).startsWith("Place 40 x 3/4 = 30.");
        assertThat(MatchEngine.evaluate(a, b, TWO_OF_FOUR, DEFAULT, TODAY).score()).isEqualTo(63);    // flagged case 3
        var inside = MatchEngine.evaluate(a, b, DISTRICT_IN_REGION, DEFAULT, TODAY);              // flagged case 4
        assertThat(inside.score()).isEqualTo(83);
        assertThat(inside.strength()).isEqualTo(Strength.STRONG);
        assertThat(inside.messageFor(inside.shareA())).contains("20% of your areas are shared");
        assertThat(inside.messageFor(inside.shareB())).contains("100% of your areas are shared");
    }

    @Test
    void scorePartsTable_exactSameDates() {
        Side a = a("SMC", "2027-03-10", "2027-03-14");
        Side b = b("SMC", "2027-03-10", "2027-03-14");
        var m = MatchEngine.evaluate(a, b, SAME_AREA, DEFAULT, TODAY);
        assertThat(m.score()).isEqualTo(100);
        assertThat(m.datesMeet()).isEqualTo(DatesMeet.EXACT_SAME);
        assertThat(MatchEngine.evaluate(a, b, THREE_OF_FOUR, DEFAULT, TODAY).score()).isEqualTo(90);
        assertThat(MatchEngine.evaluate(a, b, TWO_OF_FOUR, DEFAULT, TODAY).score()).isEqualTo(80);
        assertThat(MatchEngine.evaluate(a, b, DISTRICT_IN_REGION, DEFAULT, TODAY).score()).isEqualTo(100);
    }

    @Test
    void differentTypesScoreNoTypePointsButAreStillFlaggedWhenPlaceAndDatesAreClose() {
        Side a = a("SMC", "2027-03-10", "2027-03-14");
        Side b = b("BEDNET", "2027-03-10", "2027-03-14");
        var m = MatchEngine.evaluate(a, b, SAME_AREA, DEFAULT, TODAY);
        assertThat(m.score()).isEqualTo(70);
        assertThat(m.strength()).isEqualTo(Strength.GOOD);
        assertThat(m.sameType()).isFalse();
        assertThat(MatchEngine.evaluate(a, b, THREE_OF_FOUR, DEFAULT, TODAY).score()).isEqualTo(60);
        assertThat(MatchEngine.evaluate(a, b, TWO_OF_FOUR, DEFAULT, TODAY)).isNull();
        assertThat(m.suggestion()).contains("The campaign types differ (SMC and BEDNET).");
        assertThat(m.messageFor(m.shareA())).contains("Your campaign types are different");
    }

    @Test
    void percentagesGapTable_15MinusTheGap() {
        Side a = a("SMC", "2027-03-10", "2027-03-14");
        assertThat(MatchEngine.evaluate(a, b("SMC", "2027-03-15", "2027-03-19"), SAME_AREA, DEFAULT, TODAY).score()).isEqualTo(84); // gap 1
        var gap6 = MatchEngine.evaluate(a, b("SMC", "2027-03-20", "2027-03-24"), SAME_AREA, DEFAULT, TODAY);
        assertThat(gap6.score()).isEqualTo(79);
        assertThat(gap6.gapDays()).isEqualTo(6);
        assertThat(gap6.messageFor(gap6.shareA())).contains("Your dates do not overlap (6 days apart)");
        assertThat(MatchEngine.evaluate(a, b("SMC", "2027-03-28", "2027-04-01"), SAME_AREA, DEFAULT, TODAY).score()).isEqualTo(71); // gap 14
        assertThat(MatchEngine.evaluate(a, b("SMC", "2027-03-29", "2027-04-02"), SAME_AREA, DEFAULT, TODAY)).isNull(); // gap 15
    }

    @Test
    void cutOffsUseTheExactScore_79point6IsAGoodMatchShownAs79() {
        // 8 shared days out of 25 together: dates 9.6, so 40 + 9.6 + 30 = 79.6
        var m = MatchEngine.evaluate(a("SMC", "2027-03-01", "2027-03-20"), b("SMC", "2027-03-13", "2027-03-25"), SAME_AREA, DEFAULT, TODAY);
        assertThat(m.exactScore()).isEqualTo(79.6);
        assertThat(m.strength()).isEqualTo(Strength.GOOD);
        assertThat(m.score()).isEqualTo(79);
        // 2 of 4 areas: 20 + 9.6 + 30 = 59.6, under the cut-off
        assertThat(MatchEngine.evaluate(a("SMC", "2027-03-01", "2027-03-20"), b("SMC", "2027-03-13", "2027-03-25"),
                TWO_OF_FOUR, DEFAULT, TODAY)).isNull();
    }

    @Test
    void weightsAreCountrySettings() {
        var m = MatchEngine.evaluate(a("SMC", "2027-03-10", "2027-03-14"), b("BEDNET", "2027-03-10", "2027-03-14"),
                SAME_AREA, new Settings(14, 60, 80, 50, 30, 20), TODAY);
        assertThat(m.score()).isEqualTo(80);
        assertThat(m.calculation()).startsWith("Place 50 x 1/1 = 50.");
    }

    private static Side round(String origin, String series, String first, String last) {
        return new Side("SMC", origin, series, SourceKind.HCM, Stage.PLANNED, LocalDate.parse(first), LocalDate.parse(last), "SMC", "SMC");
    }

    @Test
    void roundsOfOneSeriesAreNotCompared_unlessTheyShareADay() {
        Side r1 = round("HCM|ng", "smc-2027", "2027-03-10", "2027-03-14");
        assertThat(MatchEngine.evaluate(r1, round("HCM|ng", "SMC-2027 ", "2027-03-20", "2027-03-24"), SAME_AREA, DEFAULT, TODAY)).isNull();
        // the same id elsewhere is another series, and no id is no series
        assertThat(MatchEngine.evaluate(r1, round("CSV|", "smc-2027", "2027-03-20", "2027-03-24"), SAME_AREA, DEFAULT, TODAY)).isNotNull();
        assertThat(MatchEngine.evaluate(round("HCM|ng", null, "2027-03-10", "2027-03-14"),
                round("HCM|ng", null, "2027-03-20", "2027-03-24"), SAME_AREA, DEFAULT, TODAY)).isNotNull();
        assertThat(MatchEngine.evaluate(r1, round("HCM|ng", "smc-2027", "2027-03-14", "2027-03-18"), SAME_AREA, DEFAULT, TODAY)).isNotNull();
    }

    private static Side named(String organisation, String name, String first, String last) {
        return new Side(name, "MANUAL|", null, SourceKind.PAPER, Stage.PLANNED, LocalDate.parse(first), LocalDate.parse(last), "POLIO",
                "Polio vaccination", organisation);
    }

    @Test
    void aTeamsOwnNextRoundIsNotCompared_theSameDaysAre() {
        Side r1 = named("Test Health", "Polio house visits", "2027-03-10", "2027-03-12");
        assertThat(MatchEngine.evaluate(r1, named(" test  health", "Polio House Visits", "2027-03-22", "2027-03-24"), SAME_AREA, DEFAULT, TODAY)).isNull();
        // the same days, another team, another name, or no organisation: compared like any others
        assertThat(MatchEngine.evaluate(r1, named("Test Health", "Polio house visits", "2027-03-12", "2027-03-14"), SAME_AREA, DEFAULT, TODAY)).isNotNull();
        assertThat(MatchEngine.evaluate(r1, named("Other Health", "Polio house visits", "2027-03-22", "2027-03-24"), SAME_AREA, DEFAULT, TODAY)).isNotNull();
        assertThat(MatchEngine.evaluate(r1, named("Test Health", "Polio mop-up", "2027-03-22", "2027-03-24"), SAME_AREA, DEFAULT, TODAY)).isNotNull();
        assertThat(MatchEngine.evaluate(named(null, "Polio house visits", "2027-03-10", "2027-03-12"),
                named(null, "Polio house visits", "2027-03-22", "2027-03-24"), SAME_AREA, DEFAULT, TODAY)).isNotNull();
    }

    @Test
    void theSameNameOnTheSameDaysIsAnOverlap() {
        // two people each added "Polio vaccination" in the calendar: 24-29 and 24-26
        Side a = side("Polio vaccination", "MANUAL|", "POLIO", "2027-03-24", "2027-03-29", Stage.CONFIRMED, SourceKind.PAPER);
        Side b = side("Polio vaccination", "MANUAL|", "POLIO", "2027-03-24", "2027-03-26", Stage.CONFIRMED, SourceKind.PAPER);
        var m = MatchEngine.evaluate(a, b, SAME_AREA, DEFAULT, TODAY);
        assertThat(m.score()).isEqualTo(85);
        assertThat(m.strength()).isEqualTo(Strength.STRONG);
    }

    @Test
    void bothConfirmedWithNoSharedDayRaiseNothing_aPlannedOneIsStillFlagged_completedIsNotChecked() {
        Side a = side("A", "org:a", "SMC", "2027-03-10", "2027-03-14", Stage.CONFIRMED, SourceKind.HCM);
        Side b = side("B", "org:b", "SMC", "2027-03-16", "2027-03-20", Stage.CONFIRMED, SourceKind.HCM);
        assertThat(MatchEngine.evaluate(a, b, SAME_AREA, DEFAULT, TODAY)).isNull();
        Side planned = side("B", "org:b", "SMC", "2027-03-16", "2027-03-20", Stage.PLANNED, SourceKind.PAPER);
        var m = MatchEngine.evaluate(a, planned, SAME_AREA, DEFAULT, TODAY);
        assertThat(m).isNotNull();
        assertThat(m.room()).isEqualTo(MatchEngine.Room.CAMPAIGN_B);
        assertThat(MatchEngine.evaluate(a("SMC", "2026-12-01", "2026-12-05"), b("SMC", "2026-12-01", "2026-12-05"),
                SAME_AREA, DEFAULT, TODAY)).isNull();
    }

    @Test
    void flaggedCaseRow1_bothConfirmedInHcmPartlyOverlapSameType_wordForWord() {
        Side a = side("Campaign A", "org:a", "SMC", "2027-03-10", "2027-03-14", Stage.CONFIRMED, SourceKind.HCM);
        Side b = side("Campaign B", "org:b", "SMC", "2027-03-12", "2027-03-16", Stage.CONFIRMED, SourceKind.HCM);
        var m = MatchEngine.evaluate(a, b, SAME_AREA, DEFAULT, TODAY);
        assertThat(m.room()).isEqualTo(MatchEngine.Room.NEITHER);
        assertThat(m.suggestion()).containsExactly(
                "These two campaigns are in the same area on the same days (3 days: 12 Mar to 14 Mar 2027).",
                "Both campaigns are the same campaign type (SMC).",
                "You may like to ask the other team how you can work together. You could share visits on those days, or run one after the other.",
                "Both campaigns are in HCM. You may like to use the co-delivery template in HCM Console to set them up together.");
        assertThat(m.messageFor(m.shareA())).containsExactly("Strong match (83%)", "60% of your campaign's days overlap",
                "100% of your areas are shared", "Your campaign type matches theirs");
    }

    @Test
    void twoPlannedCampaigns_eitherTeamCanChange_eachInItsOwnPlace() {
        Side a = side("Campaign A", "org:a", "SMC", "2027-03-10", "2027-03-14", Stage.PLANNED, SourceKind.OTHER_PLATFORM);
        Side b = side("Campaign B", "org:b", "SMC", "2027-03-12", "2027-03-16", Stage.PLANNED, SourceKind.PAPER);
        var m = MatchEngine.evaluate(a, b, SAME_AREA, DEFAULT, TODAY);
        assertThat(m.room()).isEqualTo(MatchEngine.Room.EITHER);
        assertThat(m.suggestion()).contains("Both campaigns are still being planned (they start on 10 Mar 2027 and "
                + "12 Mar 2027), so either team can change. You may like to agree on dates and areas together. "
                + "Campaign A can be changed in its own platform and Campaign B in the calendar.");
    }

    @Test
    void plannedHasMoreRoomThanConfirmed() {
        Side planned = side("Campaign A", "org:a", "SMC", "2027-03-10", "2027-03-14", Stage.PLANNED, SourceKind.PAPER);
        Side confirmed = side("Campaign B", "org:b", "SMC", "2027-03-12", "2027-03-16", Stage.CONFIRMED, SourceKind.HCM);
        var m = MatchEngine.evaluate(planned, confirmed, SAME_AREA, DEFAULT, TODAY);
        assertThat(m.room()).isEqualTo(MatchEngine.Room.CAMPAIGN_A);
        assertThat(m.suggestion()).contains("Campaign A is still being planned and starts on 10 Mar 2027, so it can "
                + "change more easily. If you both agree, you may like to update its dates or areas so the two fit "
                + "together. You can do this in the calendar.");
    }

    @Test
    void onlyAPartnerCanSayPlanned_hcmAndNoStageAreConfirmed() {
        assertThat(Stage.ownerChoice("PLANNED", SourceKind.PAPER)).isEqualTo(Stage.PLANNED);
        assertThat(Stage.ownerChoice(" planned ", SourceKind.OTHER_PLATFORM)).isEqualTo(Stage.PLANNED);
        assertThat(Stage.ownerChoice("PLANNED", SourceKind.HCM)).isEqualTo(Stage.CONFIRMED);
        assertThat(Stage.ownerChoice(null, SourceKind.PAPER)).isEqualTo(Stage.CONFIRMED);
        assertThat(Stage.ownerChoice("CONFIRMED", SourceKind.PAPER)).isEqualTo(Stage.CONFIRMED);
        assertThat(Stage.on(TODAY, LocalDate.parse("2027-03-01"), LocalDate.parse("2027-03-05"), Stage.PLANNED))
                .isEqualTo(Stage.PLANNED);
        assertThat(Stage.on(LocalDate.parse("2027-03-02"), LocalDate.parse("2027-03-01"), LocalDate.parse("2027-03-05"),
                Stage.PLANNED)).isEqualTo(Stage.ONGOING);
    }

    @Test
    void roomLines_confirmedHasMoreRoomThanOngoing_andTheOngoingOneKeepsItsDates() {
        LocalDate today = LocalDate.of(2027, 3, 12);
        Side confirmed = side("Bednet A", "org:a", "BEDNET", "2027-03-15", "2027-03-20", Stage.CONFIRMED, SourceKind.OTHER_PLATFORM);
        Side ongoing = side("Bednet B", "org:b", "BEDNET", "2027-03-10", "2027-03-16", Stage.PLANNED, SourceKind.PAPER);
        var m = MatchEngine.evaluate(confirmed, ongoing, SAME_AREA, DEFAULT, today);
        assertThat(m.stageB()).isEqualTo(Stage.ONGOING);
        assertThat(m.suggestion()).contains(
                "Bednet A is confirmed and starts on 15 Mar 2027. It has more room to change than the other campaign. "
                        + "If you both agree, you may like to update its dates or areas so the two fit together. "
                        + "You can do this in its own platform.",
                "Bednet B is ongoing and started on 10 Mar 2027, so its dates stay the same.");
        assertThat(m.suggestion()).noneMatch(l -> l.contains("HCM Console"));
    }

    @Test
    void daysApartWording() {
        var m = MatchEngine.evaluate(a("SMC", "2027-03-10", "2027-03-14"), b("SMC", "2027-03-20", "2027-03-24"), SAME_AREA, DEFAULT, TODAY);
        assertThat(m.suggestion().get(0)).isEqualTo("These two campaigns are in the same area, 6 days apart.");
        assertThat(m.suggestion().get(2)).isEqualTo("You may like to ask the other team if you can run one after the other, or work together.");
        assertThat(m.reasonCode()).isEqualTo("OVERLAP_DAYS_APART");
    }

    @Test
    void aWiderWindowNeverGivesMoreThan14DatesPointsSoTheScoreStaysWithin100() {
        Side a = a("SMC", "2027-03-10", "2027-03-14");
        Settings wide = new Settings(60, 60, 80);
        var fiveApart = MatchEngine.evaluate(a, b("SMC", "2027-03-19", "2027-03-23"), SAME_AREA, wide, TODAY);
        assertThat(fiveApart.datesPoints()).isEqualTo(13.07);                      // 14 x (61 - 5) / 60
        assertThat(fiveApart.score()).isEqualTo(83);
        assertThat(fiveApart.calculation()).contains("Dates 14 x (61 - 5) / 60 = 13.07.");
        // different types, 41 days apart: 40 + 4.67 + 0, under the cut-off (it was flagged at 60 before)
        assertThat(MatchEngine.evaluate(a, b("BEDNET", "2027-04-24", "2027-04-28"), SAME_AREA, wide, TODAY)).isNull();
        // the widest window allowed, one day apart: still at most 14 dates points
        var max = MatchEngine.evaluate(a, b("SMC", "2027-03-15", "2027-03-19"), SAME_AREA, new Settings(365, 60, 80), TODAY);
        assertThat(max.datesPoints()).isLessThanOrEqualTo(14.0);
        assertThat(max.score()).isLessThanOrEqualTo(100);
    }

    @Test
    void theSheetsGapPointsAreUnchangedForThe14DayWindow() {
        for (int gap = 1; gap <= 14; gap++) {
            assertThat(MatchEngine.apartPoints(gap, 14)).isEqualTo(15.0 - gap);
        }
    }
}
