package org.egov.hcm.report.core.run;

import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

@Validated
@ConfigurationProperties("report.run")
public record RunSettings(@NotNull Duration queuedCheckAfter, @NotNull Duration lease, @NotNull Duration heartbeat,
        @Min(1) int attempts, @NotNull Duration retryDelay, @DecimalMin("1.0") double retryMultiplier, @NotNull Duration leftoverAge) {

    @AssertTrue(message = "report.run.leftover-age must be longer than the lease")
    public boolean isLeftoverAgeValid() {
        return leftoverAge == null || lease == null || leftoverAge.compareTo(lease) > 0;
    }

    @AssertTrue(message = "report.run durations must be positive and heartbeat shorter than lease")
    public boolean isDurationsValid() {
        return queuedCheckAfter == null || lease == null || heartbeat == null || retryDelay == null
                || queuedCheckAfter.isPositive() && heartbeat.isPositive() && retryDelay.isPositive()
                && heartbeat.compareTo(lease) < 0;
    }
}
