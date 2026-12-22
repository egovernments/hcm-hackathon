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
    private static final Place THREE_OF_FOUR = new Place(3, 4, 4, 3, "District", false);
    private static final Place TWO_OF_FOUR = new Place(2, 4, 3, 3, "District", false);
    private static final Place ONE_OF_FIVE = new Place(1, 5, 5, 1, "District", false);

    private static Side side(String name, String owner, String type, String first, String last, Stage stage, SourceKind source) {
        return new Side(name, owner, null, source, stage, LocalDate.parse(first), LocalDate.parse(last), type, type);
    }

    private static Side a(String type, String first, String last) {
        return side("Campaign A", "org:a", type, first, last, Stage.PLANNED, SourceKind.HCM);
    }

    private static Side b(String type, String first, String last) {
        return side("Campaign B", "org:b", type, first, last, Stage.PLANNED, SourceKind.HCM);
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
        assertThat(MatchEngine.evaluate(a, b, SAME_AREA, DEFAULT, TODAY).score()).isEqualTo(83);      // 0.8286
        var m = MatchEngine.evaluate(a, b, THREE_OF_FOUR, DEFAULT, TODAY);                         // 0.7286
        assertThat(m.score()).isEqualTo(73);
        assertThat(m.strength()).isEqualTo(Strength.GOOD);
        assertThat(MatchEngine.evaluate(a, b, ONE_OF_FIVE, DEFAULT, TODAY)).isNull();              // 0.5086: not sent
    }

    @Test
    void scorePartsTable_exactSameDates() {
        Side a = a("SMC", "2027-03-10", "2027-03-14");
        Side b = b("SMC", "2027-03-10", "2027-03-14");
        var m = MatchEngine.evaluate(a, b, SAME_AREA, DEFAULT, TODAY);
        assertThat(m.score()).isEqualTo(100);
        assertThat(m.datesMeet()).isEqualTo(DatesMeet.EXACT_SAME);
        assertThat(MatchEngine.evaluate(a, b, THREE_OF_FOUR, DEFAULT, TODAY).score()).isEqualTo(90);
        assertThat(MatchEngine.evaluate(a, b, ONE_OF_FIVE, DEFAULT, TODAY).score()).isEqualTo(68);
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
                new Place(2, 4, 4, 2, "District", false), DEFAULT, TODAY)).isNull();
    }

    @Test
    void weightsAreCountrySettings() {
        var m = MatchEngine.evaluate(a("SMC", "2027-03-10", "2027-03-14"), b("BEDNET", "2027-03-10", "2027-03-14"),
                SAME_AREA, new Settings(14, 60, 80, 50, 30, 20), TODAY);
        assertThat(m.score()).isEqualTo(80);
        assertThat(m.calculation()).startsWith("Place 50 x 1/1 = 50.");
    }

    @Test
    void roundsOfOneCampaignAreNotCompared_butOnlyForTheSameOwner() {
        Side r1 = new Side("SMC round 1", "org:nmep", "smc-2027", SourceKind.HCM, Stage.PLANNED,
                LocalDate.parse("2027-03-10"), LocalDate.parse("2027-03-14"), "SMC", "SMC");
        Side r2 = new Side("SMC round 2", "org:nmep", "smc-2027", SourceKind.HCM, Stage.PLANNED,
                LocalDate.parse("2027-03-20"), LocalDate.parse("2027-03-24"), "SMC", "SMC");
        assertThat(MatchEngine.evaluate(r1, r2, SAME_AREA, DEFAULT, TODAY)).isNull();
        Side otherOwnerSameSeries = new Side("SMC partner", "org:partner", "smc-2027", SourceKind.OTHER_PLATFORM,
                Stage.PLANNED, LocalDate.parse("2027-03-20"), LocalDate.parse("2027-03-24"), "SMC", "SMC");
        assertThat(MatchEngine.evaluate(r1, otherOwnerSameSeries, SAME_AREA, DEFAULT, TODAY)).isNotNull();
        Side sameOwnerSameName = new Side("SMC round 1", "org:nmep", null, SourceKind.HCM, Stage.PLANNED,
                LocalDate.parse("2027-03-12"), LocalDate.parse("2027-03-14"), "SMC", "SMC");
        assertThat(MatchEngine.evaluate(r1, sameOwnerSameName, SAME_AREA, DEFAULT, TODAY)).isNull();
    }

    @Test
    void bothSettledWithNoSharedDayRaiseNothing_completedIsNotChecked() {
        Side a = side("A", "org:a", "SMC", "2027-03-10", "2027-03-14", Stage.CONFIRMED, SourceKind.HCM);
        Side b = side("B", "org:b", "SMC", "2027-03-16", "2027-03-20", Stage.CONFIRMED, SourceKind.HCM);
        assertThat(MatchEngine.evaluate(a, b, SAME_AREA, DEFAULT, TODAY)).isNull();
        Side planned = side("B", "org:b", "SMC", "2027-03-16", "2027-03-20", Stage.PLANNED, SourceKind.HCM);
        assertThat(MatchEngine.evaluate(a, planned, SAME_AREA, DEFAULT, TODAY)).isNotNull();
        assertThat(MatchEngine.evaluate(a("SMC", "2026-12-01", "2026-12-05"), b("SMC", "2026-12-01", "2026-12-05"),
                SAME_AREA, DEFAULT, TODAY)).isNull();
    }

    @Test
    void flaggedCaseRow1_bothPlannedInHcmPartlyOverlapSameType_wordForWord() {
        var m = MatchEngine.evaluate(a("SMC", "2027-03-10", "2027-03-14"), b("SMC", "2027-03-12", "2027-03-16"), SAME_AREA, DEFAULT, TODAY);
        assertThat(m.suggestion()).containsExactly(
                "These two campaigns are in the same area on the same days (3 days: 12 Mar to 14 Mar 2027).",
                "Both campaigns are the same campaign type (SMC).",
                "You may like to ask the other team how you can work together. You could share visits on those days, or run one after the other.",
                "Both campaigns are still being planned (they start on 10 Mar 2027 and 12 Mar 2027), so either team can change. "
                        + "You may like to agree on dates and areas together. You can do this in HCM.",
                "Both campaigns are in HCM. HCM Console may have a template to set them up as one.");
        assertThat(m.messageFor(m.shareA())).containsExactly("Strong match (83%)", "60% of your campaign's days overlap",
                "100% of your areas are shared", "Your campaign type matches theirs");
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
}
