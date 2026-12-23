package org.egov.hcm.report.adapter;

import java.time.Duration;
import java.util.function.Predicate;
import java.util.function.Supplier;
import org.egov.hcm.report.error.ReportException;
import org.springframework.core.retry.RetryException;
import org.springframework.core.retry.RetryPolicy;
import org.springframework.core.retry.RetryTemplate;
import org.springframework.core.retry.Retryable;

public final class Retries {

    private Retries() {
    }

    public static boolean positive(Duration value) {
        return value == null || (!value.isZero() && !value.isNegative());
    }

    public static Runner runner(int attempts, Duration initialDelay, double multiplier, Predicate<Throwable> retryable, Supplier<ReportException> exhausted) {
        RetryPolicy policy = RetryPolicy.builder()
                .maxRetries(attempts - 1L)
                .delay(initialDelay)
                .multiplier(multiplier)
                .predicate(retryable)
                .build();
        return new Runner(new RetryTemplate(policy), exhausted);
    }

    public record Runner(RetryTemplate template, Supplier<ReportException> exhausted) {

        public <T> T run(Retryable<T> call) {
            try {
                return template.execute(call);
            } catch (RetryException e) {
                if (e.getLastException() instanceof ReportException known) {
                    throw known;
                }
                throw exhausted.get();
            }
        }
    }
}
