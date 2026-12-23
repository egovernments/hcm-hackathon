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
import org.springframework.core.retry.RetryException;
import org.springframework.core.retry.RetryPolicy;
import org.springframework.core.retry.RetryTemplate;
import org.springframework.core.retry.Retryable;
import org.springframework.validation.annotation.Validated;

@Configuration
@EnableConfigurationProperties(FileStoreConfig.Settings.class)
public class FileStoreConfig {

    public static boolean positive(Duration value) {
        return value == null || (!value.isZero() && !value.isNegative());
    }

    @Validated
    @ConfigurationProperties("report.filestore")
    public record Settings(@NotNull Adapter adapter, @NotNull Duration idleTimeout, @Valid @NotNull Retry retry) {

        public enum Adapter { s3, egov }

        @AssertTrue(message = "report.filestore.idle-timeout must be a positive duration")
        public boolean isIdleTimeoutPositive() {
            return positive(idleTimeout);
        }
    }

    public record Retry(@Min(value = 1, message = "report.filestore.retry.attempts must be at least 1") int attempts,
                        @NotNull Duration initialDelay,
                        @DecimalMin(value = "1.0", message = "report.filestore.retry.multiplier must be at least 1.0") double multiplier) {

        @AssertTrue(message = "report.filestore.retry.initial-delay must be a positive duration")
        public boolean isInitialDelayPositive() {
            return positive(initialDelay);
        }

        public Runner runner(Predicate<Throwable> transientFailure) {
            RetryPolicy policy = RetryPolicy.builder()
                    .maxRetries(attempts - 1L)
                    .delay(initialDelay)
                    .multiplier(multiplier)
                    .predicate(transientFailure)
                    .build();
            return new Runner(new RetryTemplate(policy));
        }
    }

    public record Runner(RetryTemplate template) {

        public <T> T run(Retryable<T> call) {
            try {
                return template.execute(call);
            } catch (RetryException e) {
                if (e.getLastException() instanceof ReportException known) {
                    throw known;
                }
                throw new ReportException(ErrorCode.FILESTORE_UNAVAILABLE, "File store unavailable", "The file store did not accept the request", Map.of());
            }
        }
    }
}
