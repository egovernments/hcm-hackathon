package org.egov.hcm.report.core.export;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.List;
import java.util.Locale;
import org.egov.hcm.report.core.config.TemplateCatalog.RowLimit;
import org.egov.hcm.report.core.config.TemplateCatalog.RowScope;
import org.egov.hcm.report.model.FilePlan;
import org.egov.hcm.report.model.ReportFormat;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.stereotype.Component;

@Component
@EnableConfigurationProperties(ExportSettings.class)
public class OutputPlanner {

    public record SheetEstimate(long rows, int columns) {
    }

    private static final double BYTES_PER_MB = 1024.0 * 1024.0;

    private final ExportSettings settings;
    private final ReportWriters writers;

    public OutputPlanner(ExportSettings settings, ReportWriters writers) {
        this.settings = settings;
        this.writers = writers;
    }

    public FilePlan plan(String format, List<SheetEstimate> sheets, RowLimit limit, boolean zipParts) {
        if (sheets.isEmpty()) {
            throw new IllegalArgumentException("a report has at least one sheet");
        }
        ReportWriter writer = writers.has(format) ? writers.get(format) : null;
        long rowsPerUnit = Math.min(limit.rows(), writer == null ? Long.MAX_VALUE : writer.maxRowsPerSheet());
        int sheetsPerFile = Math.min(settings.maxSheetsPerWorkbook(), writer == null ? Integer.MAX_VALUE : writer.maxSheets());
        long units = 0;
        long cells = 0;
        for (SheetEstimate sheet : sheets) {
            units += Math.max(1, ceilDiv(sheet.rows(), rowsPerUnit));
            cells += (sheet.rows() + 1) * sheet.columns();
        }
        boolean inOneFile = limit.per() == RowScope.SHEET && sheetsPerFile > 1;
        long parts = inOneFile ? ceilDiv(units, sheetsPerFile) : units;
        double mb = cells * settings.bytesPerCellOf(format) / BYTES_PER_MB;
        return new FilePlan(ReportFormat.fromValue(format.toUpperCase(Locale.ROOT)), (int) parts, inOneFile ? (int) units : 0,
                zipParts && parts > 1, BigDecimal.valueOf(mb).setScale(2, RoundingMode.UP));
    }

    private static long ceilDiv(long a, long b) {
        return (a + b - 1) / b;
    }
}
