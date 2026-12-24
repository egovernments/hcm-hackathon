package org.egov.fieldwatch.config;

import java.time.Duration;
import java.time.LocalTime;
import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * The daily summary emails. Set in application.properties under fieldwatch.summary.
 *
 * @param enabled  false: no summaries. A flag without a time limit then gets a grouped email of its own
 * @param times    when they go out, in the campaign's time zone. None: the same as switched off
 * @param lateness how long after its time one may still go out, for example after a restart. Then the next one covers it
 * @param rules    most kinds of new flags listed in one email
 * @param areas    most areas named in one email, the rest are counted
 */
@ConfigurationProperties("fieldwatch.summary")
public record SummaryProperties(boolean enabled, List<LocalTime> times, Duration lateness, int rules, int areas) {
    public SummaryProperties {
        times = times == null ? List.of() : List.copyOf(times);
    }

    public boolean isOn() {
        return enabled && !times.isEmpty();
    }
}
