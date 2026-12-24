package org.egov.hcm.report.core.run;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.egov.hcm.report.core.config.TemplateCatalog.AlertOp;
import org.egov.hcm.report.core.config.TemplateCatalog.AlertRule;
import org.egov.hcm.report.core.config.TemplateCatalog.Column;
import org.egov.hcm.report.core.config.TemplateCatalog.ColumnType;
import org.egov.hcm.report.core.config.TemplateCatalog.InsightRule;
import org.egov.hcm.report.core.config.TemplateCatalog.Kind;
import org.egov.hcm.report.core.config.TemplateCatalog.Layout;
import org.egov.hcm.report.core.config.TemplateCatalog.Measure;
import org.egov.hcm.report.core.config.TemplateCatalog.MeasureOp;
import org.egov.hcm.report.core.config.TemplateCatalog.Operand;
import org.egov.hcm.report.core.config.TemplateCatalog.PersonalData;
import org.egov.hcm.report.core.config.TemplateCatalog.Template;
import org.egov.hcm.report.core.query.OutputColumn;
import org.egov.hcm.report.core.spec.ResolvedSheet;
import org.egov.hcm.report.core.spec.SpecColumn;
import org.egov.hcm.report.model.RowFilter;
import org.egov.hcm.report.model.RunSummary.SourceEnum;
import org.junit.jupiter.api.Test;

class RunSummarizerTests {

    static final Measure COVERAGE = new Measure("coverage_pct", MeasureOp.RATIO, List.of(key("reached"), key("target")), new BigDecimal(100));
    static final Measure GAP = new Measure("gap", MeasureOp.DIFF, List.of(key("target"), key("reached")), null);
    static final Measure TOTAL = new Measure("total", MeasureOp.SUM, List.of(key("day_n")), null);
    static final AlertRule BELOW_80 = new AlertRule("coverage_pct", AlertOp.LT, new BigDecimal(80));
    static final List<String> BY_AREA = List.of("boundary", "target", "reached", "coverage_pct");
    static final List<String> BY_CYCLE = List.of("boundary", "cycle", "target", "reached", "coverage_pct");
    static final Map<String, String> LABELS = Map.of("coverage_pct", "Coverage", "target", "Target", "reached", "Reached", "total", "Total", "gap", "Gap",
            "BND_DISTRICT_A1", "District One", "BND_DISTRICT_A2", "District Two", "BND_DISTRICT_A3", "District Three");

    record Table(ResolvedSheet sheet, List<OutputColumn> columns) {
    }

    static Operand key(String key) {
        return new Operand(List.of(key), null);
    }

    static Template template(String measure, AlertRule alert) {
        return new Template("DEMO", Kind.BASE, null, true, "T", "D", null, null, null, null, null, null, null, null, null, null, null, null,
                alert == null ? null : List.of(alert), measure == null ? null : List.of(new InsightRule(measure, List.of())));
    }

    static OutputColumn output(int index, String key, PersonalData rule, boolean hidden) {
        ColumnType type = switch (key) {
            case "boundary", "username" -> ColumnType.STRING;
            case "coverage_pct" -> ColumnType.PERCENT;
            default -> ColumnType.INTEGER;
        };
        return new OutputColumn("_c" + (index + 1), key, key, type, key.equals("cycle") ? "00" : null, null, rule, hidden);
    }

    static Table table(String sheet, Layout layout, List<String> groupBy, Measure measure, Set<String> personal, List<String> keys) {
        List<OutputColumn> outputs = new ArrayList<>();
        List<SpecColumn> columns = new ArrayList<>();
        for (String key : keys) {
            outputs.add(output(outputs.size(), key, personal.contains(key) ? new PersonalData(true, null, null) : null, false));
            columns.add(new SpecColumn(key, new Column(key, ColumnType.STRING, null, null, null, null, null), null,
                    key.equals(measure.key()) ? measure : null, null));
        }
        return new Table(new ResolvedSheet(sheet, null, layout, columns, groupBy, null, null, List.of(), Map.of(), 3, null, null), outputs);
    }

    static Table coverage(List<String> keys) {
        return table("coverage", Layout.AGGREGATE, keys.stream().filter(List.of("boundary", "cycle", "username")::contains).toList(),
                COVERAGE, Set.of(), keys);
    }

    static Map<String, Object> row(Object... values) {
        Map<String, Object> row = new HashMap<>();
        for (int i = 0; i < values.length; i++) {
            row.put("_c" + (i + 1), values[i]);
        }
        return row;
    }

    static RunSummarizer summarizer(Template template) {
        return new RunSummarizer(UUID.randomUUID(), template, Set.of(), 5);
    }

    static long feed(RunSummarizer summarizer, Table table, Object[]... rows) {
        summarizer.sheet(table.sheet(), table.columns());
        Arrays.stream(rows).forEach(values -> summarizer.row(row(values)));
        return rows.length;
    }

    static Object[] of(Object... values) {
        return values;
    }

    static String text(RunSummarizer summarizer, long rows) {
        return summarizer.summary(rows, LABELS).orElseThrow().getText();
    }

    static String text(Template template, Table table, Object[]... rows) {
        RunSummarizer summarizer = summarizer(template);
        return text(summarizer, feed(summarizer, table, rows));
    }

    static String covered(List<String> keys, Object[]... rows) {
        return text(template("coverage_pct", BELOW_80), coverage(keys), rows);
    }

    @Test
    void theOverallValueIsARatioOfSumsNotAnAverageOfRatios() {
        assertThat(covered(BY_AREA, of("BND_DISTRICT_A1", 100L, 50L, 50.0), of("BND_DISTRICT_A2", 10L, 10L, 100.0),
                of("BND_DISTRICT_A3", 890L, 760L, 85.39325842696630)))
                .isEqualTo("Rows in the report: 3. Coverage is 82.00% overall. Rows with Coverage below 80.00%: 1 of 3. "
                        + "Lowest is District One at 50.00%. Highest is District Two at 100.00%. "
                        + "The largest gap between Target and Reached is 130, in District Three.");
    }

    @Test
    void severalCyclesAreNeverAddedTogether() {
        assertThat(covered(BY_CYCLE, of("BND_DISTRICT_A1", 2, 20L, 6L, 30.0), of("BND_DISTRICT_A2", 2, 10L, 9L, 90.0),
                of("BND_DISTRICT_A1", 1, 20L, 13L, 65.0), of("BND_DISTRICT_A2", 1, 10L, 10L, 100.0)))
                .isEqualTo("Rows in the report: 4. The figures below are for cycle 02. Coverage is 50.00% overall. "
                        + "Rows with Coverage below 80.00%: 1 of 2. Lowest is District One at 30.00%. Highest is District Two at 90.00%. "
                        + "The largest gap between Target and Reached is 14, in District One. Coverage was 76.67% in cycle 01 and 50.00% in cycle 02.");
    }

    @Test
    void aSplitSheetAddsUpOverItsPartsAndASecondSheetIsNotCountedAgain() {
        RunSummarizer summarizer = summarizer(template("coverage_pct", null));
        feed(summarizer, coverage(BY_AREA), of("BND_DISTRICT_A1", 100L, 50L, 50.0));
        feed(summarizer, coverage(BY_AREA), of("BND_DISTRICT_A2", 300L, 270L, 90.0));
        Table second = table("again", Layout.AGGREGATE, List.of("boundary"), COVERAGE, Set.of(), BY_AREA);
        feed(summarizer, second, of("BND_DISTRICT_A3", 1000L, 0L, 0.0));
        assertThat(text(summarizer, 3)).isEqualTo("Rows in the report: 3. Coverage is 80.00% overall. "
                + "Lowest is District One at 50.00%. Highest is District Two at 90.00%.");
    }

    @Test
    void aRemovedComponentColumnRemovesTheOverallValueAndTheTrend() {
        assertThat(covered(List.of("boundary", "cycle", "reached", "coverage_pct"), of("BND_DISTRICT_A1", 1, 5L, 50.0),
                of("BND_DISTRICT_A2", 1, 9L, 90.0), of("BND_DISTRICT_A1", 2, 7L, 70.0), of("BND_DISTRICT_A2", 2, 9L, 90.0)))
                .isEqualTo("Rows in the report: 4. The figures below are for cycle 02. Rows with Coverage below 80.00%: 1 of 2. "
                        + "Lowest is District One at 70.00%. Highest is District Two at 90.00%.");
        assertThat(covered(List.of("boundary", "target", "reached"), of("BND_DISTRICT_A1", 10L, 5L))).isEqualTo("Rows in the report: 1.");
        assertThat(covered(List.of("target", "reached", "coverage_pct"), of(10L, 5L, 50.0)))
                .isEqualTo("Rows in the report: 1. Coverage is 50.00% overall. Rows with Coverage below 80.00%: 1 of 1.");
    }

    @Test
    void aRowDividedByZeroHasNoValueAndHidesAnOverallValueItWouldDistort() {
        assertThat(covered(BY_AREA, of("BND_DISTRICT_A1", 0L, 0L, null), of("BND_DISTRICT_A2", 10L, 9L, 90.0)))
                .isEqualTo("Rows in the report: 2. Coverage is 90.00% overall. Rows with Coverage below 80.00%: 0 of 2.");
        assertThat(covered(BY_AREA, of("BND_DISTRICT_A1", 0L, 23L, null), of("BND_DISTRICT_A2", 10L, 9L, 90.0)))
                .isEqualTo("Rows in the report: 2. Rows with Coverage below 80.00%: 0 of 2.");
        assertThat(covered(BY_AREA, of("BND_DISTRICT_A1", 0L, 0L, null))).isEqualTo("Rows in the report: 1.");
        assertThat(covered(BY_AREA, of("BND_DISTRICT_A1", 0L, 0L, Double.NaN))).isEqualTo("Rows in the report: 1.");
    }

    @Test
    void personalColumnsAreNeverReadEvenForARoleThatSeesThem() {
        Table hidden = table("coverage", Layout.AGGREGATE, List.of("boundary"), COVERAGE, Set.of("coverage_pct"), BY_AREA);
        assertThat(text(template("coverage_pct", BELOW_80), hidden, of("BND_DISTRICT_A1", 10L, 5L, 50.0))).isEqualTo("Rows in the report: 1.");
        Table area = table("coverage", Layout.AGGREGATE, List.of("boundary"), COVERAGE, Set.of("boundary", "reached"), BY_AREA);
        assertThat(text(template("coverage_pct", null), area, of("BND_DISTRICT_A1", 10L, 5L, 50.0), of("BND_DISTRICT_A2", 10L, 9L, 90.0)))
                .isEqualTo("Rows in the report: 2.");
        assertThat(covered(List.of("boundary", "username", "target", "reached", "coverage_pct"),
                of("BND_DISTRICT_A1", "synthetic-user", 10L, 5L, 50.0), of("BND_DISTRICT_A2", "synthetic-user", 10L, 9L, 90.0)))
                .isEqualTo("Rows in the report: 2. Coverage is 70.00% overall. Rows with Coverage below 80.00%: 1 of 2.");
    }

    @Test
    void aHiddenGroupingColumnMeansARowIsNotAPlace() {
        Table table = coverage(BY_AREA);
        List<OutputColumn> columns = new ArrayList<>(table.columns());
        columns.add(output(4, "username", null, true));
        assertThat(text(template("coverage_pct", null), new Table(table.sheet(), columns), of("BND_DISTRICT_A1", 10L, 5L, 50.0, "x"),
                of("BND_DISTRICT_A1", 10L, 9L, 90.0, "y"))).isEqualTo("Rows in the report: 2. Coverage is 70.00% overall.");
    }

    @Test
    void aTiedOrUnnamedPlaceIsNotNamed() {
        assertThat(covered(BY_AREA, of("BND_DISTRICT_A1", 10L, 0L, 0.0), of("BND_DISTRICT_A2", 10L, 0L, 0.0), of("BND_DISTRICT_A3", 10L, 9L, 90.0)))
                .contains("Highest is District Three at 90.00%.").doesNotContain("Lowest");
        assertThat(covered(BY_AREA, of("BND_NO_LABEL", 10L, 0L, 0.0), of(null, 10L, 10L, 100.0), of("BND_DISTRICT_A3", 10L, 9L, 90.0)))
                .doesNotContain("Lowest", "Highest", "BND_");
    }

    @Test
    void aTiedOrAbsentGapIsNotNamed() {
        assertThat(covered(BY_AREA, of("BND_DISTRICT_A1", 10L, 5L, 50.0), of("BND_DISTRICT_A2", 100L, 95L, 95.0))).doesNotContain("largest gap");
        assertThat(covered(BY_AREA, of("BND_DISTRICT_A1", 10L, 10L, 100.0), of("BND_DISTRICT_A2", 10L, 12L, 120.0))).doesNotContain("largest gap");
    }

    @Test
    void aFilteredReportMakesNoClaimAboutTheWhole() {
        Table all = coverage(BY_CYCLE);
        ResolvedSheet s = all.sheet();
        Table filtered = new Table(new ResolvedSheet(s.key(), null, s.layout(), s.columns(), s.groupBy(), null, null, List.of(), Map.of(), 3, null,
                new RowFilter()), all.columns());
        assertThat(text(template("coverage_pct", BELOW_80), filtered, of("BND_DISTRICT_A1", 1, 10L, 4L, 40.0),
                of("BND_DISTRICT_A1", 2, 10L, 5L, 50.0), of("BND_DISTRICT_A2", 2, 10L, 6L, 60.0)))
                .isEqualTo("Rows in the report: 3. The figures below are for cycle 02. Only the rows that pass the filter on the figures are counted. "
                        + "Lowest is District One at 50.00%. Highest is District Two at 60.00%. "
                        + "The largest gap between Target and Reached is 5, in District One.");
    }

    @Test
    void areasFarFromTheRestAreCountedOnlyWhenThereAreEnough() {
        Object[][] rows = new Object[8][];
        for (int i = 0; i < rows.length; i++) {
            long reached = i == 0 ? 5 : 80 + i;
            rows[i] = of("BND_" + i, 100L, reached, (double) reached);
        }
        assertThat(covered(BY_AREA, rows)).contains("Areas with Coverage far from the rest: 1 of 8.");
        assertThat(covered(BY_AREA, Arrays.copyOf(rows, 7))).doesNotContain("far from the rest");
        assertThat(covered(BY_AREA, Arrays.stream(rows).map(r -> of(r[0], 100L, 85L, 85.0)).toArray(Object[][]::new))).doesNotContain("far from the rest");
    }

    @Test
    void aSumIsAddedUpAndADifferenceIsNot() {
        Table days = table("data", Layout.PIVOT, List.of("boundary", "username"), TOTAL, Set.of("username"), List.of("boundary", "username", "total"));
        assertThat(text(template("total", null), days, of("BND_DISTRICT_A1", "u1", 11L), of("BND_DISTRICT_A2", "u2", 7L)))
                .isEqualTo("Rows in the report: 2. Total is 18 overall.");
        Table gaps = table("data", Layout.AGGREGATE, List.of("boundary"), GAP, Set.of(), List.of("boundary", "target", "reached", "gap"));
        assertThat(text(template("gap", new AlertRule("gap", AlertOp.LT, BigDecimal.ZERO)), gaps, of("BND_DISTRICT_A1", 5L, 7L, -2L),
                of("BND_DISTRICT_A2", 9L, 6L, 3L))).isEqualTo("Rows in the report: 2. Rows with Gap below 0: 1 of 2. "
                        + "Lowest is District One at -2. Highest is District Two at 3.");
    }

    @Test
    void aMeasureOverFiguresThatOverlapIsLeftOut() {
        RunSummarizer summarizer = new RunSummarizer(UUID.randomUUID(), template("coverage_pct", BELOW_80), Set.of("reached"), 5);
        feed(summarizer, coverage(BY_AREA), of("BND_DISTRICT_A1", 10L, 5L, 50.0));
        assertThat(text(summarizer, 1)).isEqualTo("Rows in the report: 1.");
    }

    @Test
    void anEmptyReportSaysSoAndAListOrAReportWithoutATemplateGetsItsRowCount() {
        assertThat(covered(BY_CYCLE)).isEqualTo("No data matched the report.");
        Table list = table("data", Layout.LIST, List.of(), COVERAGE, Set.of(), BY_AREA);
        assertThat(text(template("coverage_pct", BELOW_80), list, of("BND_DISTRICT_A1", 10L, 5L, 50.0))).isEqualTo("Rows in the report: 1.");
        assertThat(text((Template) null, coverage(BY_AREA), of("BND_DISTRICT_A1", 10L, 5L, 50.0))).isEqualTo("Rows in the report: 1.");
        assertThat(text(template(null, null), coverage(BY_AREA), of("BND_DISTRICT_A1", 10L, 5L, 50.0))).isEqualTo("Rows in the report: 1.");
    }

    @Test
    void tooManyCyclesOrAnUnknownOneLeaveOnlyTheRowCount() {
        Object[][] six = new Object[6][];
        for (int i = 0; i < six.length; i++) {
            six[i] = of("BND_DISTRICT_A1", i + 1, 10L, 5L, 50.0);
        }
        assertThat(covered(BY_CYCLE, six)).isEqualTo("Rows in the report: 6.");
        assertThat(covered(BY_CYCLE, of("BND_DISTRICT_A1", null, 10L, 5L, 50.0))).isEqualTo("Rows in the report: 1.");
    }

    @Test
    void wordsComeFromTheLabelsAndASentenceThatWouldPassTheLimitIsLeftOut() {
        Map<String, String> labels = new HashMap<>(LABELS);
        labels.put("HCM_REPORT_SUMMARY_ROWS", "Lignes : {rows}, c'est tout.");
        labels.put("HCM_REPORT_SUMMARY_OVERALL", "HCM_REPORT_SUMMARY_OVERALL");
        labels.put("BND_DISTRICT_A1", "A".repeat(1200));
        labels.put("BND_DISTRICT_A2", "Dis\u0000trict\n{value} $1");
        RunSummarizer summarizer = summarizer(template("coverage_pct", null));
        long rows = feed(summarizer, coverage(BY_AREA), of("BND_DISTRICT_A1", 10L, 5L, 50.0), of("BND_DISTRICT_A2", 10L, 9L, 90.0));
        assertThat(summarizer.summary(rows, labels).orElseThrow()).satisfies(summary -> {
            assertThat(summary.getSource()).isEqualTo(SourceEnum.TEMPLATE);
            assertThat(summary.getText()).hasSizeLessThanOrEqualTo(RunSummarizer.MAX_LENGTH)
                    .isEqualTo("Lignes : 2, c'est tout. Coverage is 70.00% overall. Highest is Dis trict {value} $1 at 90.00%.");
        });
    }

    @Test
    void aFailureLeavesTheSummaryOutAndNeverReachesTheRun() {
        RunSummarizer summarizer = summarizer(template("coverage_pct", null));
        summarizer.sheet(coverage(BY_AREA).sheet(), coverage(BY_AREA).columns());
        summarizer.row(null);
        summarizer.row(row("BND_DISTRICT_A1", 10L, 5L, 50.0));
        assertThat(summarizer.summary(2, LABELS)).isEmpty();
    }

    static final RunSummarizer.Coverage TWO_WEEKS = new RunSummarizer.Coverage(LocalDate.of(2026, 1, 1), LocalDate.of(2026, 1, 14), false,
            List.of("BND_DISTRICT_A2", "BND_DISTRICT_A1"), 10);

    static String covering(RunSummarizer.Coverage coverage) {
        return summarizer(null).summary(1, LABELS, coverage).orElseThrow().getText();
    }

    static RunSummarizer.Coverage dates(LocalDate from, LocalDate to, boolean wholeCampaign) {
        return new RunSummarizer.Coverage(from, to, wholeCampaign, List.of(), 10);
    }

    @Test
    void thePeriodAndTheAreasFollowTheFirstSentence() {
        RunSummarizer summarizer = summarizer(template("coverage_pct", null));
        long rows = feed(summarizer, coverage(BY_AREA), of("BND_DISTRICT_A1", 10L, 5L, 50.0), of("BND_DISTRICT_A2", 10L, 9L, 90.0));
        assertThat(summarizer.summary(rows, LABELS, TWO_WEEKS).orElseThrow().getText()).isEqualTo("Rows in the report: 2. "
                + "Period: 2026-01-01 to 2026-01-14 (14 days). Areas (2): District One, District Two. Coverage is 70.00% overall. "
                + "Lowest is District One at 50.00%. Highest is District Two at 90.00%.");
        assertThat(summarizer(null).summary(0, LABELS, TWO_WEEKS).orElseThrow().getText())
                .isEqualTo("No data matched the report. Period: 2026-01-01 to 2026-01-14 (14 days). Areas (2): District One, District Two.");
        assertThat(covering(RunSummarizer.Coverage.NONE)).isEqualTo("Rows in the report: 1.");
    }

    @Test
    void noRangeIsTheWholeCampaignWithItsDatesWhenTheyAreKnown() {
        assertThat(covering(dates(LocalDate.of(2026, 1, 1), LocalDate.of(2026, 1, 31), true)))
                .isEqualTo("Rows in the report: 1. Period: the whole campaign, 2026-01-01 to 2026-01-31 (31 days).");
        assertThat(covering(dates(null, null, true))).isEqualTo("Rows in the report: 1. Period: the whole campaign.");
        assertThat(covering(dates(LocalDate.of(2026, 1, 31), LocalDate.of(2026, 1, 1), true))).isEqualTo("Rows in the report: 1. Period: the whole campaign.");
    }

    @Test
    void aSingleDayAnOpenRangeOrAReversedOneIsSaidAsItIs() {
        LocalDate day = LocalDate.of(2026, 1, 5);
        assertThat(covering(dates(day, day, false))).isEqualTo("Rows in the report: 1. Period: 2026-01-05, a single day.");
        assertThat(covering(dates(day, null, false))).isEqualTo("Rows in the report: 1. Period: from 2026-01-05.");
        assertThat(covering(dates(null, day, false))).isEqualTo("Rows in the report: 1. Period: up to 2026-01-05.");
        assertThat(covering(dates(day, day.minusDays(1), false))).isEqualTo("Rows in the report: 1.");
    }

    @Test
    void areasPastTheLimitAreCountedAndAnAreaWithoutALabelKeepsItsCode() {
        assertThat(covering(new RunSummarizer.Coverage(null, null, false,
                List.of("BND_DISTRICT_A2", "BND_DISTRICT_A3", "BND_DISTRICT_A1", "BND_DISTRICT_A1"), 2)))
                .isEqualTo("Rows in the report: 1. Areas (3): District One, District Three and 1 more.");
        assertThat(covering(new RunSummarizer.Coverage(null, null, false, List.of("BND_DISTRICT_Z9"), 10)))
                .isEqualTo("Rows in the report: 1. Areas (1): BND_DISTRICT_Z9.");
        assertThat(covering(new RunSummarizer.Coverage(null, null, false, List.of("BND_DISTRICT_A1"), 0))).isEqualTo("Rows in the report: 1.");
    }

    @Test
    void aFailureWorkingOutTheCoverageLeavesTheSummaryOut() {
        assertThat(summarizer(null).summary(1, LABELS, () -> {
            throw new IllegalStateException("test");
        })).isEmpty();
    }

    @Test
    void anAreaSentenceThatWouldPassTheLimitIsLeftOutAndTheRestStays() {
        Map<String, String> labels = new HashMap<>(LABELS);
        labels.put("BND_DISTRICT_A1", "A".repeat(RunSummarizer.MAX_LENGTH));
        String text = summarizer(null).summary(1, labels, TWO_WEEKS).orElseThrow().getText();
        assertThat(text).hasSizeLessThanOrEqualTo(RunSummarizer.MAX_LENGTH)
                .isEqualTo("Rows in the report: 1. Period: 2026-01-01 to 2026-01-14 (14 days).");
    }
}
