package org.egov.hcm.report.core.export;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.List;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.junit.jupiter.api.Test;

class ReportWritersTests {

    @Test
    void writersAreFoundByFormatName() {
        CsvWriter csv = new CsvWriter();
        ReportWriters writers = new ReportWriters(List.of(csv, new XlsxWriter(), new PdfWriter()));
        assertThat(writers.get("CSV")).isSameAs(csv);
        assertThat(writers.get("csv")).isSameAs(csv);
        assertThat(writers.has("CSV")).isTrue();
        assertThat(csv.contentType()).isEqualTo("text/csv; charset=utf-8");
        assertThat(csv.extension()).isEqualTo("csv");
        assertThat(writers.get("pdf")).isInstanceOf(PdfWriter.class);
    }

    @Test
    void aFormatWithoutAWriterIsAClearError() {
        ReportWriters writers = new ReportWriters(List.of(new CsvWriter()));
        assertThat(writers.has("PDF")).isFalse();
        assertThatThrownBy(() -> writers.get("PDF")).isInstanceOfSatisfying(ReportException.class, e -> {
            assertThat(e.code()).isEqualTo(ErrorCode.INVALID_REQUEST);
            assertThat(e.params()).containsEntry("format", "PDF");
        });
    }

    @Test
    void twoWritersForOneFormatStopStartUp() {
        assertThatThrownBy(() -> new ReportWriters(List.of(new CsvWriter(), new CsvWriter())))
                .isInstanceOf(IllegalStateException.class);
    }
}
