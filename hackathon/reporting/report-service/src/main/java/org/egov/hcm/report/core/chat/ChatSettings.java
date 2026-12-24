package org.egov.hcm.report.core.chat;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import java.time.Duration;
import org.hibernate.validator.constraints.time.DurationMin;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

@Validated
@ConfigurationProperties("report.chat")
public record ChatSettings(@Min(1) int rounds, @Min(1) int historyTurns, @Min(0) int cards, @Min(1) int areaMatches,
        @NotNull @DurationMin(seconds = 1) Duration idleTimeout,
        @Min(0) @Max(26) int pastReports, @Min(0) int levelTries, @NotNull Duration turnWait) {
}
