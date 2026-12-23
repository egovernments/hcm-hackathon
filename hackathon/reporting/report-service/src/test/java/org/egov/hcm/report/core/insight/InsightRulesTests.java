package org.egov.hcm.report.core.insight;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import org.egov.hcm.report.core.insight.FigureReader.Row;
import org.egov.hcm.report.core.insight.InsightRules.Found;
import org.junit.jupiter.api.Test;

class InsightRulesTests {

    static final LocalDate TODAY = LocalDate.parse("2026-01-11");
    static final LocalDate START = LocalDate.parse("2026-01-01");
    static final LocalDate END = LocalDate.parse("2026-01-21");

    static Row coverage(String parent, String area, int target, Integer reached) {
        return new Row(List.of("TOP", parent, area), reached == null ? Map.of("cycle", 1, "target", target)
                : Map.of("cycle", 1, "target", target, "reached", reached));
    }

    static Row stock(String area, int issued, int inHand) {
        return new Row(List.of("TOP", area), Map.of("product_name", "X", "issued", issued, "in_hand", inHand));
    }

    @Test
    void expectationGrowsWithTheCampaignOnlyWhenThereIsOneCycle() {
        assertThat(InsightRules.expectedPct(80, START, END, TODAY, true)).isEqualTo(40);
        assertThat(InsightRules.expectedPct(80, START, END, TODAY, false)).isEqualTo(80);
        assertThat(InsightRules.expectedPct(80, START, END, END, true)).isEqualTo(80);
        assertThat(InsightRules.expectedPct(80, null, null, TODAY, true)).isEqualTo(80);
        assertThat(InsightRules.expectedPct(80, START, END, START.minusDays(3), true)).isZero();
    }

    @Test
    void eachParentCountsItsOwnAreasAndNamesTheWorst() {
        List<Found> found = InsightRules.behind(List.of(coverage("A", "A1", 100, 90), coverage("A", "A2", 100, 50),
                coverage("A", "A3", 100, null), coverage("B", "B1", 100, 80), coverage("B", "B2", 0, 0)), 80);
        assertThat(found).singleElement().satisfies(f -> {
            assertThat(f.boundaryCode()).isEqualTo("A");
            assertThat(f.figures()).containsEntry("behindCount", 2).containsEntry("areaCount", 3)
                    .containsEntry("worstBoundaryCode", "A3").containsEntry("worstGapPct", 80.0);
            assertThat(f.text()).isEqualTo("2 of 3 areas are behind the expected coverage of 80%. The largest gap is 80 points.");
        });
    }

    @Test
    void theForecastAddsTheRecentRateForTheDaysLeft() {
        List<Found> found = InsightRules.forecast(List.of(coverage("A", "A1", 100, 40), coverage("B", "B1", 100, 90)),
                List.of(coverage("A", "A1", 100, 14), coverage("B", "B1", 100, 14)), 7, END, TODAY);
        assertThat(found).singleElement().satisfies(f -> {
            assertThat(f.boundaryCode()).isEqualTo("A");
            assertThat(f.figures()).containsEntry("forecastPct", 60.0).containsEntry("dailyReached", 2.0).containsEntry("daysLeft", 10L);
        });
        assertThat(InsightRules.forecast(List.of(coverage("A", "A1", 100, 40)), List.of(), 7, TODAY, TODAY)).isEmpty();
        assertThat(InsightRules.forecast(List.of(coverage("A", "A1", 100, 40)), List.of(), 7, null, TODAY)).isEmpty();
    }

    @Test
    void stockThatRunsOutOrIsBelowZeroIsARisk() {
        List<Found> found = InsightRules.stock(List.of(stock("A", 100, 60), stock("B", 100, 80), stock("C", 0, 0), stock("D", 10, -1)), 10, 7);
        assertThat(found).singleElement().satisfies(f -> assertThat(f.figures()).containsEntry("lowCount", 1L)
                .containsEntry("negativeCount", 1L).containsEntry("balanceCount", 4));
    }
}
