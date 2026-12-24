package org.egov.hcm.report.core.run;

import jakarta.validation.constraints.Min;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

/** Settings of the run summary: how many area names it lists before it counts the rest. */
@Validated
@ConfigurationProperties("report.summary")
public record SummarySettings(@Min(1) int maxAreas) {
}
