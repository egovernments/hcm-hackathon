package org.egov.hcm.report.adapter;

import jakarta.validation.Valid;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import java.time.Duration;
import java.util.Map;
import java.util.function.Predicate;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Configuration;
import org.springframework.validation.annotation.Validated;

@Configuration
@EnableConfigurationProperties(FileStoreConfig.Settings.class)
public class FileStoreConfig {

    @Validated
    @ConfigurationProperties("report.filestore")
    public record Settings(@NotNull Adapter adapter, @NotNull Duration idleTimeout, @Valid @NotNull Retry retry) {

        public enum Adapter { s3, egov, db }

        @AssertTrue(message = "report.filestore.idle-timeout must be a positive duration")
        public boolean isIdleTimeoutPositive() {
            return Retries.positive(idleTimeout);
        }
    }

    public record Retry(@Min(value = 1, message = "report.filestore.retry.attempts must be at least 1") int attempts,
                        @NotNull Duration initialDelay,
                        @DecimalMin(value = "1.0", message = "report.filestore.retry.multiplier must be at least 1.0") double multiplier) {

        @AssertTrue(message = "report.filestore.retry.initial-delay must be a positive duration")
        public boolean isInitialDelayPositive() {
            return Retries.positive(initialDelay);
        }

        public Retries.Runner runner(Predicate<Throwable> transientFailure) {
            return Retries.runner(attempts, initialDelay, multiplier, transientFailure,
                    () -> new ReportException(ErrorCode.FILESTORE_UNAVAILABLE, "File store unavailable", "The file store did not accept the request", Map.of()));
        }
    }
}
