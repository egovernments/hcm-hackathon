package org.egov.fieldwatch.engine;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import org.egov.fieldwatch.TestSettings;
import org.egov.fieldwatch.checks.Delivery;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.config.TuningProperties;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class CampaignDayTest {
    private static final Instant START = Instant.parse("2026-01-14T18:30:00Z"); // midnight in India
    private static final Instant END = Instant.parse("2026-01-16T18:30:00Z");

    private static CampaignDay at(double speed) {
        return at(speed, true);
    }

    private static CampaignDay at(double speed, boolean clockGoesOn) {
        TuningProperties tuning = mock(TuningProperties.class);
        when(tuning.engine()).thenReturn(new TuningProperties.Engine(Duration.ZERO, Duration.between(START, END), clockGoesOn));
        return new CampaignDay(new FieldWatchProperties("", ZoneId.of("Asia/Kolkata"), "aa", "CMP-1", LocalDate.of(2026, 1, 15),
                List.of(), List.of(), speed, 0, ""), tuning);
    }

    /** Otherwise no review deadline would ever pass on a finished day. The rules must not see that time, or every worker would look out of sync. */
    @ParameterizedTest
    @ValueSource(doubles = {0, 1e10})
    void afterTheReplayTheClockGoesOnButTheRecordsDoNot(double speed) throws InterruptedException {
        CampaignDay day = at(speed);
        Instant before = Instant.now();
        day.load(List.of(), null);
        Thread.sleep(20);
        assertThat(day.now()).isBetween(END.plusMillis(15), END.plus(Duration.between(before, Instant.now())).plusMillis(1));
        assertThat(day.dataTime()).isEqualTo(END);
    }

    @Test
    void afterARestartTheClockGoesOnFromTheLastEvent() {
        CampaignDay day = at(0);
        Instant last = END.plus(Duration.ofHours(5));
        day.load(List.of(), last);
        assertThat(day.now()).isBetween(last, last.plusSeconds(5));
        day.load(List.of(), START); // an entry from an earlier replay
        assertThat(day.now()).isBetween(END, END.plusSeconds(5));
    }

    @Test
    void aHeldClockStandsAtTheEnd() {
        CampaignDay day = at(0, false);
        assertThat(day.now()).isEqualTo(END);
        day.load(List.of(), null);
        assertThat(day.now()).isEqualTo(END);
        assertThat(day.standsStill()).isTrue();
        assertThat(at(1).standsStill()).isFalse();
    }

    @Test
    void theClockRunsAtTheGivenSpeedOnceTheDayIsLoaded() throws InterruptedException {
        CampaignDay day = at(600);
        assertThat(day.now()).isEqualTo(START);
        Instant before = Instant.now();
        day.load(List.of(), null);
        Thread.sleep(20);
        Instant now = day.now();
        long atMost = Duration.between(before, Instant.now()).toMillis() + 1;
        assertThat(now).isBetween(START.plusSeconds(6), START.plusMillis(atMost * 600));
    }

    @Test
    void aHeldClockStopsAtTheEndOfAReplay() throws InterruptedException {
        CampaignDay day = at(1e10, false);
        day.load(List.of(), null);
        Thread.sleep(20);
        assertThat(day.now()).isEqualTo(END);
    }

    @Test
    void onlyWhatTheServerHadReceivedIsVisible() {
        Delivery a = new Delivery("W-1", "d1/", Instant.parse("2026-01-15T04:00:00Z"), Instant.parse("2026-01-15T10:00:00Z"));
        Delivery b = new Delivery("W-1", "d1/", Instant.parse("2026-01-15T04:05:00Z"), Instant.parse("2026-01-15T10:00:01Z"));
        CampaignDay day = at(0);
        assertThat(day.arrivedBy(END)).isEmpty();
        day.load(List.of(a, b), null);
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
