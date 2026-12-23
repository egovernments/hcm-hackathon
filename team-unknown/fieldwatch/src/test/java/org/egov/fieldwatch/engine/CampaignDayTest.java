package org.egov.fieldwatch.engine;

import org.egov.fieldwatch.TestSettings;
import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import org.egov.fieldwatch.checks.Delivery;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.junit.jupiter.api.Test;

class CampaignDayTest {
    private static final Instant START = Instant.parse("2026-01-14T18:30:00Z"); // midnight in India
    private static final Instant END = Instant.parse("2026-01-16T18:30:00Z");

    private static CampaignDay at(double speed) {
        return new CampaignDay(new FieldWatchProperties("", ZoneId.of("Asia/Kolkata"), "aa", "CMP-1", LocalDate.of(2026, 1, 15),
                List.of(), List.of(), speed, 0, ""), TestSettings.TUNING);
    }

    @Test
    void atSpeedZeroTheClockStandsAtTheEnd() {
        CampaignDay day = at(0);
        assertThat(day.now()).isEqualTo(END);
        day.load(List.of());
        assertThat(day.now()).isEqualTo(END);
        assertThat(day.standsStill()).isTrue();
        assertThat(at(1).standsStill()).isFalse();
    }

    @Test
    void theClockRunsAtTheGivenSpeedOnceTheDayIsLoaded() throws InterruptedException {
        CampaignDay day = at(600);
        assertThat(day.now()).isEqualTo(START);
        Instant before = Instant.now();
        day.load(List.of());
        Thread.sleep(20);
        Instant now = day.now();
        long atMost = Duration.between(before, Instant.now()).toMillis() + 1;
        assertThat(now).isBetween(START.plusSeconds(6), START.plusMillis(atMost * 600));
    }

    @Test
    void theClockStopsAtTheEndOfTheReplay() throws InterruptedException {
        CampaignDay day = at(1e10);
        day.load(List.of());
        Thread.sleep(20);
        assertThat(day.now()).isEqualTo(END);
    }

    @Test
    void onlyWhatTheServerHadReceivedIsVisible() {
        Delivery a = new Delivery("W-1", "d1/", Instant.parse("2026-01-15T04:00:00Z"), Instant.parse("2026-01-15T10:00:00Z"));
        Delivery b = new Delivery("W-1", "d1/", Instant.parse("2026-01-15T04:05:00Z"), Instant.parse("2026-01-15T10:00:01Z"));
        CampaignDay day = at(0);
        assertThat(day.arrivedBy(END)).isEmpty();
        day.load(List.of(a, b));
        assertThat(day.arrivedBy(Instant.parse("2026-01-15T09:59:59Z"))).isEmpty();
        assertThat(day.arrivedBy(Instant.parse("2026-01-15T10:00:00Z"))).containsExactly(a);
        assertThat(day.arrivedBy(END)).containsExactly(a, b);
    }

    @Test
    void withoutACampaignDayItIsTheRealTime() {
        CampaignDay none = new CampaignDay(new FieldWatchProperties("", ZoneId.of("Asia/Kolkata"), "", "", null, List.of(), List.of(), 0, 0, ""), TestSettings.TUNING);
        Instant before = Instant.now();
        assertThat(none.now()).isBetween(before, Instant.now());
        assertThat(none.standsStill()).isFalse(); // so waiting times on the scoreboard are real too
    }
}
