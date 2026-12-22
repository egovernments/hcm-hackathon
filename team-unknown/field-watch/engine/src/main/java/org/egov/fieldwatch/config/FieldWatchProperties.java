package org.egov.fieldwatch.config;

import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties("fieldwatch")
public record FieldWatchProperties(
        String salt, ZoneId timezone, String tenant, String campaign, LocalDate day,
        List<String> areaLevels, List<String> allowedOrigins, double replaySpeed, long runEveryMs, String databaseUrl) {

    public boolean hasSource() {
        return day != null && !databaseUrl.isBlank() && !tenant.isBlank() && !campaign.isBlank();
    }
}
