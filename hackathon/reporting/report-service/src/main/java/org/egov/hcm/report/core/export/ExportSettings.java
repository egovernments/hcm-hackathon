package org.egov.hcm.report.core.export;

import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import java.nio.file.Path;
import java.util.Locale;
import java.util.Map;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

@Validated
@ConfigurationProperties("report.export")
public record ExportSettings(@NotEmpty Map<String, Double> bytesPerCell, @Min(1) int maxSheetsPerWorkbook, @NotNull Path tempDir) {

    @AssertTrue(message = "report.export.bytes-per-cell needs a positive default and positive entries")
    public boolean isBytesPerCellValid() {
        return bytesPerCell != null && bytesPerCell.get("default") != null
                && bytesPerCell.values().stream().allMatch(v -> v != null && v > 0);
    }

    double bytesPerCellOf(String format) {
        Double own = bytesPerCell.get(format.toLowerCase(Locale.ROOT));
        return own != null ? own : bytesPerCell.get("default");
    }
}
