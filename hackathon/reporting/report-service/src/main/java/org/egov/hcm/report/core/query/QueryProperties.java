package org.egov.hcm.report.core.query;

import java.util.Map;
import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties("report.query")
public record QueryProperties(Map<String, String> databaseOverrides, Map<String, String> tables) {

    public QueryProperties {
        databaseOverrides = databaseOverrides == null ? Map.of() : Map.copyOf(databaseOverrides);
        tables = tables == null ? Map.of() : Map.copyOf(tables);
    }
}
