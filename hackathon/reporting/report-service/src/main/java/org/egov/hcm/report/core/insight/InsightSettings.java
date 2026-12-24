package org.egov.hcm.report.core.insight;

import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import java.time.Duration;
import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

@Validated
@ConfigurationProperties("report.insights")
public record InsightSettings(@NotNull List<InsightRuleCode> rules, @Min(1) int depth, @Min(1) int recentDays, @Min(1) int stockDays, @Min(0) int endedDays,
        @NotNull Duration staleAfter, @Min(2) int minUsers, @Min(1) int usagePerRule) {
}
