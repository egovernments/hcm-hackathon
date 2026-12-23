package org.egov.hcm.report.error;

import java.io.IOException;
import java.io.InputStream;
import java.util.EnumMap;
import java.util.EnumSet;
import java.util.List;
import java.util.Map;
import org.egov.hcm.report.model.ErrorCode;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.yaml.snakeyaml.Yaml;

@Component
public class ErrorCatalogue {

    private static final String CONTRACT = "contract/report-service.yaml";

    public record Entry(HttpStatus status, boolean retryable) {
    }

    private final Map<ErrorCode, Entry> entries = new EnumMap<>(ErrorCode.class);

    @SuppressWarnings("unchecked")
    public ErrorCatalogue() throws IOException {
        try (InputStream in = new ClassPathResource(CONTRACT).getInputStream()) {
            Map<String, Object> contract = new Yaml().load(in);
            for (Map<String, Object> row : (List<Map<String, Object>>) contract.get("x-error-catalogue")) {
                entries.put(ErrorCode.fromValue((String) row.get("code")),
                        new Entry(HttpStatus.valueOf((Integer) row.get("httpStatus")), (Boolean) row.get("retryable")));
            }
        }
        EnumSet<ErrorCode> missing = EnumSet.allOf(ErrorCode.class);
        missing.removeAll(entries.keySet());
        if (!missing.isEmpty()) {
            throw new IllegalStateException("x-error-catalogue has no entry for " + missing);
        }
    }

    public Entry get(ErrorCode code) {
        return entries.get(code);
    }
}
