package org.egov.hcm.report.core.export;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.springframework.stereotype.Component;

@Component
public class ReportWriters {

    private final Map<String, ReportWriter> byFormat = new LinkedHashMap<>();

    public ReportWriters(List<ReportWriter> writers) {
        for (ReportWriter writer : writers) {
            if (byFormat.put(key(writer.format()), writer) != null) {
                throw new IllegalStateException("two writers for format " + writer.format());
            }
        }
    }

    public boolean has(String format) {
        return byFormat.containsKey(key(format));
    }

    public ReportWriter get(String format) {
        ReportWriter writer = byFormat.get(key(format));
        if (writer == null) {
            throw new ReportException(ErrorCode.INVALID_REQUEST, "Format not available",
                    "No file can be written in this format", Map.of("format", String.valueOf(format)));
        }
        return writer;
    }

    private static String key(String format) {
        return format == null ? "" : format.toUpperCase(Locale.ROOT);
    }
}
