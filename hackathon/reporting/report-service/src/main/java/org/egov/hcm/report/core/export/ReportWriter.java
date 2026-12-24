package org.egov.hcm.report.core.export;

import java.nio.file.Path;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import org.egov.hcm.report.core.config.TemplateCatalog;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ColumnType;
import org.egov.hcm.report.model.ErrorCode;

public interface ReportWriter {

    String format();

    String contentType();

    String extension();

    default int maxSheets() {
        return Integer.MAX_VALUE;
    }

    default long maxRowsPerSheet() {
        return Long.MAX_VALUE;
    }

    default boolean compressible() {
        return true;
    }

    Part open(Path file, Options options);

    record Column(String code, String label, ColumnType type, String format) {
    }

    record Sheet(String key, String name, List<Column> columns, List<String> notes) {

        public Sheet {
            columns = List.copyOf(columns);
            notes = List.copyOf(notes);
        }

        public Sheet(String key, String name, List<Column> columns) {
            this(key, name, columns, List.of());
        }
    }

    record Options(ZoneId zone, boolean freezeHeader, boolean autoFilter, int maxSheetNameLength) {

        public static final int EXCEL_SHEET_NAME_LIMIT = 31;
        public static final int MIN_SHEET_NAME_LIMIT = 10;

        public static Options of(ZoneId zone, TemplateCatalog.Excel excel) {
            if (excel == null) {
                return new Options(zone, true, true, EXCEL_SHEET_NAME_LIMIT);
            }
            return new Options(zone,
                    excel.freezeHeader() == null || excel.freezeHeader(),
                    excel.autoFilter() == null || excel.autoFilter(),
                    excel.maxSheetNameLength() == null ? EXCEL_SHEET_NAME_LIMIT
                            : Math.max(MIN_SHEET_NAME_LIMIT, Math.min(excel.maxSheetNameLength(), EXCEL_SHEET_NAME_LIMIT)));
        }
    }

    record Facts(long rows, int sheets, long bytes) {
    }

    interface Part extends AutoCloseable {

        void beginSheet(Sheet sheet);

        void row(Object[] values);

        void endSheet();

        @Override
        void close();

        Facts facts();
    }

    static ReportException failure() {
        return new ReportException(ErrorCode.EXPORT_FAILED, "Export failed", "The report file could not be written", Map.of());
    }
}
