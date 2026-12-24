package org.egov.fieldwatch.store;

import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.temporal.ChronoUnit;
import org.egov.fieldwatch.config.TuningProperties;
import org.springframework.stereotype.Component;

/** How long each severity may wait, from fieldwatch.tuning.review. All times are campaign time. */
@Component
public class Timers {
    private final TuningProperties.Review review;

    public Timers(TuningProperties tuning) {
        this.review = tuning.review();
    }

    /** Time allowed to start a review, or null when there is no limit. After it the flag is reported. */
    public Duration review(String severity) {
        return switch (severity) {
            case "high" -> review.high();
            case "medium" -> review.medium();
            default -> review.low();
        };
    }

    Instant reviewDue(String severity, Instant now) {
        Duration wait = review(severity);
        return wait == null ? null : now.plus(wait);
    }

    Instant closeDue(String severity, Instant now, ZoneId zone) {
        return switch (severity) {
            case "high" -> now.plus(review.highClose());
            case "medium" -> now.atZone(zone).toLocalDate().plusDays(review.mediumCloseDays()).atStartOfDay(zone).toInstant();
            default -> null;
        };
    }

    /** High at once, medium at the next full hour, low at the end of the day. All at once when the flag would be reported before that. */
    Instant firstAlert(String severity, Instant now, ZoneId zone) {
        if (severity.equals("high")) return now;
        ChronoUnit unit = severity.equals("medium") ? ChronoUnit.HOURS : ChronoUnit.DAYS;
        ZonedDateTime local = now.atZone(zone), start = local.truncatedTo(unit);
        Instant next = (start.equals(local) ? start : start.plus(1, unit)).toInstant(), due = reviewDue(severity, now);
        return due != null && !next.isBefore(due) ? now : next;
    }
}
