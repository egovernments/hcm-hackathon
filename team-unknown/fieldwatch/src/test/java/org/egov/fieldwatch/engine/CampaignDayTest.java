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
import org.egov.fieldwatch.checks.RunContext;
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
        return at(speed, clockGoesOn, List.of());
    }

    private static CampaignDay at(double speed, boolean clockGoesOn, List<LocalDate> nextDays) {
        TuningProperties tuning = mock(TuningProperties.class);
        when(tuning.engine()).thenReturn(new TuningProperties.Engine(Duration.ZERO, Duration.between(START, END), clockGoesOn, nextDays));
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

    /** A day that another day follows ends at its midnight and waits there, so the clock never runs backwards. Only the last day goes on. */
    @ParameterizedTest
    @ValueSource(doubles = {0, 1e10})
    void aReplayOfSeveralDaysGoesFromOneToTheNext(double speed) throws InterruptedException {
        LocalDate first = LocalDate.of(2026, 1, 15), later = LocalDate.of(2026, 2, 20);
        Instant laterStart = Instant.parse("2026-02-19T18:30:00Z");
        CampaignDay day = at(speed, true, List.of(later));
        assertThat(day.day()).isEqualTo(first);
        day.load(List.of(), null);
        Thread.sleep(20);
        assertThat(day.now()).isEqualTo(START.plus(Duration.ofDays(1))).isEqualTo(day.dataTime()).isEqualTo(day.end());
        assertThat(day.hasNext()).isTrue();
        assertThat(day.next()).isEqualTo(later);

        Delivery visit = new Delivery("W-1", "d1/", laterStart.plusSeconds(60), laterStart.plusSeconds(90));
        day.loadNext(List.of(visit));
        Thread.sleep(20);
        assertThat(day.day()).isEqualTo(later);
        assertThat(day.hasNext()).isFalse();
        assertThat(day.end()).isEqualTo(laterStart.plus(Duration.ofDays(2)));
        assertThat(day.now()).isAfter(day.end());
        assertThat(day.context(day.dataTime()).day()).isEqualTo(later);
        assertThat(day.arrivedBy(day.dataTime())).containsExactly(visit);
    }

    /** A phone may send the visits of the first day until its 48 hours are over. Then the rules look at that day once more, and only once. */
    @Test
    void theLateRecordsOfTheDayBeforeAreLookedAtOnce() {
        LocalDate first = LocalDate.of(2026, 1, 15);
        CampaignDay day = at(0, true, List.of(first.plusDays(1)));
        Delivery inTime = new Delivery("W-1", "d1/", START.plusSeconds(60), START.plusSeconds(90));
        Delivery late = new Delivery("W-1", "d1/", START.plusSeconds(70), END.minusSeconds(1));
        Delivery tooLate = new Delivery("W-1", "d1/", START.plusSeconds(80), END.plusSeconds(1));
        day.load(List.of(inTime, late, tooLate), null);
        assertThat(day.late(day.dataTime())).isNull();
        day.loadNext(List.of());
        assertThat(day.late(END.minusSeconds(1))).isNull();
        assertThat(day.late(END)).isEqualTo(new RunContext(List.of(inTime, late), "CMP-1", END, first, ZoneId.of("Asia/Kolkata")));
        day.lateIsDone();
        assertThat(day.late(END)).isNull();
    }

    @Test
    void theNextDayStartsAtItsMidnight() {
        CampaignDay day = at(1, true, List.of(LocalDate.of(2026, 1, 16)));
        day.load(List.of(), null);
        day.loadNext(List.of());
        assertThat(day.now()).isBetween(START.plus(Duration.ofDays(1)), START.plus(Duration.ofDays(1)).plusSeconds(5));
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

    /** On demand: the campaign clock runs from the start of the day, and an analysis up to an earlier time never sets it back. */
    @Test
    void withoutARunningEngineTheClockGoesOnBetweenAnalyses() {
        CampaignDay day = at(60);
        day.onDemand(null);
        assertThat(day.isOnDemand()).isTrue();
        assertThat(day.now()).isBetween(START, START.plusSeconds(600));
        assertThat(day.analysedUntil()).isNull();

        Instant eleven = START.plus(Duration.ofHours(11)), six = START.plus(Duration.ofHours(18));
        day.analysing(six);
        day.analysed(List.of(), six);
        assertThat(day.now()).isBetween(six, six.plusSeconds(600));
        assertThat(day.dataTime()).isEqualTo(six);
        day.analysing(eleven);
        assertThat(day.now()).isAfterOrEqualTo(six);
    }

    @Test
    void afterARestartOnDemandTheClockGoesOnWhereItWas() {
        CampaignDay day = at(0);
        day.onDemand(null);
        assertThat(day.now()).as("a finished day").isBetween(END, END.plusSeconds(5));
        Instant last = END.plus(Duration.ofHours(5));
        day.onDemand(last);
        assertThat(day.now()).isBetween(last, last.plusSeconds(5));
    }

    /** On the day itself records are still coming. A clock ahead of the real one would set the bookmark into the future, and they would never be read. */
    @ParameterizedTest
    @ValueSource(doubles = {0, 1, 1e10})
    void onDemandTheClockNeverRunsAheadOfTheRealOne(double speed) {
        CampaignDay day = today(speed);
        day.onDemand(null);
        assertThat(day.now()).isBeforeOrEqualTo(Instant.now());
        if (speed == 0) {
            assertThat(day.now()).isAfter(Instant.now().minusSeconds(5));
        }
    }

    /** What arrived while the engine was down must be found by the next analysis, not hours later. */
    @Test
    void onTheDayItselfTheClockShowsTheRealTimeAfterARestart() {
        CampaignDay day = today(0);
        day.onDemand(Instant.now().minus(Duration.ofHours(3)));
        assertThat(day.now()).isBetween(Instant.now().minusSeconds(5), Instant.now());
    }

    @Test
    void onTheDayItselfAnAnalysisUpToAnEarlierTimeDoesNotSetTheClockBack() {
        CampaignDay day = today(0);
        day.onDemand(null);
        Instant earlier = Instant.now().minus(Duration.ofHours(3));
        day.analysing(earlier);
        day.analysed(List.of(), earlier);
        assertThat(day.now()).isBetween(Instant.now().minusSeconds(5), Instant.now());
        assertThat(day.dataTime()).isEqualTo(earlier);
    }

    @Test
    void onAFinishedDayTheFirstAnalysisMaySetTheClockBackAndARestartKeepsIt() {
        CampaignDay day = at(0);
        day.onDemand(null);
        Instant two = START.plus(Duration.ofHours(14));
        day.analysing(two);
        assertThat(day.now()).isBetween(two, two.plusSeconds(5));
        day.onDemand(two);
        assertThat(day.now()).isBetween(two, two.plusSeconds(5));
    }

    private static CampaignDay today(double speed) {
        TuningProperties tuning = mock(TuningProperties.class);
        when(tuning.engine()).thenReturn(new TuningProperties.Engine(Duration.ZERO, Duration.between(START, END), true, List.of()));
        LocalDate today = LocalDate.now(ZoneId.of("Asia/Kolkata"));
        return new CampaignDay(new FieldWatchProperties("", ZoneId.of("Asia/Kolkata"), "aa", "CMP-1", today, List.of(), List.of(), speed, 0, ""), tuning);
    }
}
