package org.egov.fieldwatch.config;

import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties("fieldwatch")
public record FieldWatchProperties(
        String accessToken, String salt, ZoneId timezone, String tenant, String campaign, LocalDate day,
        List<String> areaLevels, List<String> allowedOrigins, double replaySpeed, long runEveryMs, ClickHouse clickhouse) {

    public record ClickHouse(String url, String user, String password) {}

    public boolean hasSource() {
        return day != null && !clickhouse.url().isBlank() && !tenant.isBlank() && !campaign.isBlank();
    }
}
