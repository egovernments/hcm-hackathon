package org.egov.hcm.report.adapter.anthropic;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import java.time.Duration;
import java.util.Map;
import org.egov.hcm.report.port.LlmPort.Task;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

@Validated
@ConfigurationProperties("report.llm")
public record LlmSettings(String apiKey, String baseUrl, @NotNull Map<Task, @Valid Profile> tasks) {

    public record Profile(@NotBlank String model, String fallback, @NotBlank String effort, @Min(1) long maxTokens,
            @NotNull Duration timeout, @Min(0) int retries) {
    }

    @Override
    public String toString() {
        return "LlmSettings[tasks=" + tasks + "]";
    }
}
