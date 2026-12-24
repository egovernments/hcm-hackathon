package org.egov.hcm.report.core.run;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

@Validated
@ConfigurationProperties("report.questions")
public record QuestionSettings(@Min(0) int max, @Min(2) @Max(20) int maxOptions, @Min(1) @Max(100) int behindPercent) {
}
