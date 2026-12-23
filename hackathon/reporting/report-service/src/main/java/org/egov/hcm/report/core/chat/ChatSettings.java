package org.egov.hcm.report.core.chat;

import jakarta.validation.constraints.Min;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

@Validated
@ConfigurationProperties("report.chat")
public record ChatSettings(@Min(1) int rounds, @Min(1) int historyTurns, @Min(0) int cards, @Min(1) int areaMatches) {
}
