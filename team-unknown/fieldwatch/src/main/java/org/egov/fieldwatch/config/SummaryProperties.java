package org.egov.fieldwatch.config;

import java.time.Duration;
import java.time.LocalTime;
import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * The daily summary emails. Set in application.properties under fieldwatch.summary.
 *
 * @param enabled   false: no summaries, and low flags get grouped emails of their own again
 * @param times     when they go out, in the campaign's time zone. None: the same as switched off
 * @param lateness  how long after its time one may still go out, for example after a restart. Then the next one covers it
 * @param rules     most kinds of new flags listed in one email
 * @param signature who signs. Empty: the name HCM's own screens show for the tenant
 */
@ConfigurationProperties("fieldwatch.summary")
public record SummaryProperties(boolean enabled, List<LocalTime> times, Duration lateness, int rules, String signature) {
    public SummaryProperties {
        times = times == null ? List.of() : List.copyOf(times);
        signature = signature == null ? "" : signature.strip();
    }

    public boolean isOn() {
        return enabled && !times.isEmpty();
    }
}
