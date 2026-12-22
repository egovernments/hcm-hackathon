package org.egov.fieldwatch.store;

import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.temporal.ChronoUnit;

/** How long each severity may wait. All times are campaign time. */
public final class Timers {
    private Timers() {}

    /** Time allowed to start a review, or null when there is no limit. */
    public static Duration review(String severity) {
        return switch (severity) {
            case "high" -> Duration.ofMinutes(30);
            case "medium" -> Duration.ofHours(4);
            default -> null;
        };
    }

    static Instant reviewDue(String severity, Instant now) {
        Duration wait = review(severity);
        return wait == null ? null : now.plus(wait);
    }

    static Instant closeDue(String severity, Instant now, ZoneId zone) {
        return switch (severity) {
            case "high" -> now.plus(Duration.ofHours(4));
            case "medium" -> now.atZone(zone).toLocalDate().plusDays(2).atStartOfDay(zone).toInstant();
            default -> null;
        };
    }

    /** High at once, medium at the next full hour, low at the end of the day. */
    static Instant firstAlert(String severity, Instant now, ZoneId zone) {
        if (severity.equals("high")) return now;
        ChronoUnit unit = severity.equals("medium") ? ChronoUnit.HOURS : ChronoUnit.DAYS;
        ZonedDateTime local = now.atZone(zone), start = local.truncatedTo(unit);
        return (start.equals(local) ? start : start.plus(1, unit)).toInstant();
    }
}
