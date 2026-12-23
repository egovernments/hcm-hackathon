package org.egov.hcm.report.core.export;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import org.egov.hcm.report.core.config.TemplateCatalog.RowLimit;
import org.egov.hcm.report.core.config.TemplateCatalog.RowScope;
import org.egov.hcm.report.core.export.OutputPlanner.SheetEstimate;
import org.egov.hcm.report.model.FilePlan;
import org.egov.hcm.report.model.ReportFormat;
import org.junit.jupiter.api.Test;

class OutputPlannerTests {

    private final OutputPlanner planner = new OutputPlanner(
            new ExportSettings(Map.of("default", 10.0, "csv", 12.0, "xlsx", 8.0, "pdf", 30.0), 2, Path.of("tmp")),
            new ReportWriters(List.of(new CsvWriter(), new XlsxWriter())));

    @Test
    void csvSplitsPerSheetIntoFiles() {
        FilePlan plan = planner.plan("CSV", List.of(new SheetEstimate(2_500_000, 4), new SheetEstimate(10, 4)),
                new RowLimit(1_000_000, RowScope.FILE), true);
        assertThat(plan.getFormat()).isEqualTo(ReportFormat.CSV);
        assertThat(plan.getParts()).isEqualTo(4);
        assertThat(plan.getSheets()).isZero();
        assertThat(plan.getZipped()).isTrue();
    }

    @Test
    void xlsxKeepsOneWorkbookUntilTheSheetBoundForcesAnother() {
        RowLimit limit = new RowLimit(1_000_000, RowScope.SHEET);
        FilePlan one = planner.plan("XLSX", List.of(new SheetEstimate(1_500_000, 3)), limit, true);
        assertThat(one.getParts()).isEqualTo(1);
        assertThat(one.getSheets()).isEqualTo(2);
        assertThat(one.getZipped()).isFalse();
        FilePlan two = planner.plan("XLSX", List.of(new SheetEstimate(1_500_000, 3), new SheetEstimate(0, 3)), limit, false);
        assertThat(two.getParts()).isEqualTo(2);
        assertThat(two.getSheets()).isEqualTo(3);
        assertThat(two.getZipped()).isFalse();
    }

    @Test
    void sizeComesFromConfiguredBytesPerCell() {
        FilePlan plan = planner.plan("XLSX", List.of(new SheetEstimate(1_048_575, 8)), new RowLimit(2_000_000, RowScope.SHEET), true);
        assertThat(plan.getApproxSizeMb()).isEqualByComparingTo(new BigDecimal("64.00"));
        assertThat(planner.plan("CSV", List.of(new SheetEstimate(0, 1)), new RowLimit(10, RowScope.FILE), true).getApproxSizeMb())
                .isEqualByComparingTo("0.01");
    }

    @Test
    void aFormatWithoutAWriterStillGetsAPlan() {
        FilePlan plan = planner.plan("PDF", List.of(new SheetEstimate(12_400, 5)), new RowLimit(1000, RowScope.FILE), true);
        assertThat(plan.getFormat()).isEqualTo(ReportFormat.PDF);
        assertThat(plan.getParts()).isEqualTo(13);
        assertThat(plan.getApproxSizeMb()).isEqualByComparingTo("1.78");
    }

    @Test
    void pdfWithAPerSheetLimitStillMakesOneFilePerSheet() {
        OutputPlanner withPdf = new OutputPlanner(new ExportSettings(Map.of("default", 10.0), 2, Path.of("tmp")),
                new ReportWriters(List.of(new PdfWriter())));
        FilePlan plan = withPdf.plan("PDF", List.of(new SheetEstimate(3, 1), new SheetEstimate(3, 1)), new RowLimit(10, RowScope.SHEET), true);
        assertThat(plan.getParts()).isEqualTo(2);
        assertThat(plan.getSheets()).isZero();
    }

    @Test
    void xlsxNeverPlansMoreRowsPerSheetThanTheFormatHolds() {
        FilePlan plan = planner.plan("XLSX", List.of(new SheetEstimate(2_000_000, 1)), new RowLimit(2_000_000, RowScope.SHEET), true);
        assertThat(plan.getSheets()).isEqualTo(2);
        assertThat(planner.plan("XLSX", List.of(new SheetEstimate(1_048_575, 1)), new RowLimit(2_000_000, RowScope.SHEET), true).getSheets())
                .isEqualTo(1);
    }

    @Test
    void csvWithAPerSheetLimitStillMakesOneFilePerSheet() {
        FilePlan plan = planner.plan("CSV", List.of(new SheetEstimate(3, 1), new SheetEstimate(3, 1)), new RowLimit(10, RowScope.SHEET), true);
        assertThat(plan.getParts()).isEqualTo(2);
        assertThat(plan.getSheets()).isZero();
    }

    @Test
    void noSheetsIsRefused() {
        assertThatThrownBy(() -> planner.plan("CSV", List.of(), new RowLimit(10, RowScope.FILE), true))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
