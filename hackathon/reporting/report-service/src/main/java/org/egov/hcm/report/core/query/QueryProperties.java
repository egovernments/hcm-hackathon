package org.egov.hcm.report.core.query;

import java.util.List;
import java.util.Map;
import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties("report.query")
public record QueryProperties(Map<String, String> databaseOverrides, Map<String, String> tables, int maxSlices,
        Coverage coverage) {

    public record Coverage(List<String> deliveredStatuses, String beneficiaryType) {

        public Coverage {
            if (deliveredStatuses == null || deliveredStatuses.isEmpty() || beneficiaryType == null || beneficiaryType.isBlank()) {
                throw new IllegalStateException("report.query.coverage needs delivered-statuses and beneficiary-type");
            }
            deliveredStatuses = List.copyOf(deliveredStatuses);
        }
    }

    public QueryProperties {
        databaseOverrides = databaseOverrides == null ? Map.of() : Map.copyOf(databaseOverrides);
        tables = tables == null ? Map.of() : Map.copyOf(tables);
        if (maxSlices < 1) {
            throw new IllegalStateException("report.query.max-slices must be at least 1");
        }
        if (coverage == null) {
            throw new IllegalStateException("report.query.coverage is not set");
        }
    }
}
