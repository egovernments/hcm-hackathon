package org.egov.fieldwatch.store;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import org.egov.fieldwatch.TestSettings;
import org.egov.fieldwatch.config.TuningProperties;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class TimersTest {
    private static final ZoneId ZONE = ZoneId.of("Asia/Kolkata");
    private static final Instant MIDNIGHT = Instant.parse("2026-01-16T18:30:00Z"); // 00:00 on the 17th in India
    private static final Timers TIMERS = new Timers(TestSettings.TUNING);
    private static final Instant MORNING = Instant.parse("2026-01-15T06:10:00Z"); // 11:40 on the 15th

    /** With so much time that a flag can wait for the next hour or the end of the day. */
    private static final Timers PATIENT = new Timers(new TuningProperties(null, null, null, null, null,
            new TuningProperties.Review(Duration.ofMinutes(30), Duration.ofHours(4), null, Duration.ofHours(4), 2)));

    @Test
    void highGoesAtOnceMediumAtTheNextFullHourLowAtTheEndOfTheDay() {
        assertThat(PATIENT.firstAlert("high", MORNING, ZONE)).isEqualTo(MORNING);
        assertThat(PATIENT.firstAlert("medium", MORNING, ZONE)).isEqualTo("2026-01-15T06:30:00Z");
        assertThat(PATIENT.firstAlert("low", MORNING, ZONE)).isEqualTo("2026-01-15T18:30:00Z");
    }

    @Test
    void exactlyOnTheHourNothingWaits() {
        // At replay speed 0 the clock stands at midnight for good, so waiting for the next hour would mean never.
        assertThat(PATIENT.firstAlert("medium", MIDNIGHT, ZONE)).isEqualTo(MIDNIGHT);
        assertThat(PATIENT.firstAlert("low", MIDNIGHT, ZONE)).isEqualTo(MIDNIGHT);
    }

    @ParameterizedTest
    @ValueSource(strings = {"high", "medium", "low"})
    void nobodyHearsOfAFlagOnlyAfterItWasReported(String severity) {
        assertThat(TIMERS.firstAlert(severity, MORNING, ZONE)).isEqualTo(MORNING);
    }

    @Test
    void reviewAndCloseDeadlinesFollowTheSeverity() {
        assertThat(TIMERS.reviewDue("high", MORNING)).isEqualTo("2026-01-15T06:10:30Z");
        assertThat(TIMERS.reviewDue("medium", MORNING)).isEqualTo("2026-01-15T06:11:00Z");
        assertThat(TIMERS.reviewDue("low", MORNING)).isEqualTo("2026-01-15T06:12:00Z");
        assertThat(PATIENT.reviewDue("low", MORNING)).isNull();
        assertThat(TIMERS.closeDue("high", MORNING, ZONE)).isEqualTo("2026-01-15T10:10:00Z");
        assertThat(TIMERS.closeDue("medium", MORNING, ZONE)).isEqualTo("2026-01-16T18:30:00Z");
        assertThat(TIMERS.closeDue("medium", Instant.parse("2026-01-15T20:00:00Z"), ZONE)).isEqualTo("2026-01-17T18:30:00Z");
        assertThat(TIMERS.closeDue("low", MORNING, ZONE)).isNull();
    }
}
