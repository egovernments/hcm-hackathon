package org.egov.fieldwatch.config;

import java.time.Duration;
import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * The emails about flags that stay open too long. Set in application.properties under fieldwatch.overdue. Times are campaign time.
 *
 * @param enabled      false: no such emails
 * @param high         a high flag that is still open this long after it was raised is in the email
 * @param medium       the same for a medium flag
 * @param low          the same for a low flag
 * @param gap          shortest time between two of these emails to one person
 * @param levels       supervisor levels that get it: 2 district supervisor, 3 campaign manager
 * @param managerLevel from this level on, the email has the line about a penalty
 * @param rows         most flags listed in one email, the rest are counted
 * @param title        heading and subject
 * @param penalty      the optional step for a campaign manager. Empty: left out
 */
@ConfigurationProperties("fieldwatch.overdue")
public record OverdueProperties(boolean enabled, Duration high, Duration medium, Duration low, Duration gap, List<Integer> levels, int managerLevel,
                                int rows, String title, String penalty) {
    public OverdueProperties {
        levels = levels == null ? List.of() : List.copyOf(levels);
    }

    public boolean isOn() {
        return enabled && !levels.isEmpty();
    }

    /** Whether this level hears of late flags in one email, so not of each flag that moved up as well. */
    public boolean covers(int level) {
        return isOn() && levels.contains(level);
    }

    public Duration limit(String severity) {
        return switch (severity) {
            case "high" -> high;
            case "medium" -> medium;
            default -> low;
        };
    }
}
