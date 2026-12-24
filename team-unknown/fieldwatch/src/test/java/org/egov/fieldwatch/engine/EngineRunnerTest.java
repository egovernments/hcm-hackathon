package org.egov.fieldwatch.engine;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doNothing;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.egov.fieldwatch.TestSettings;
import org.egov.fieldwatch.auth.DemoSupervisors;
import org.egov.fieldwatch.checks.Delivery;
import org.egov.fieldwatch.checks.Finding;
import org.egov.fieldwatch.checks.Rule;
import org.egov.fieldwatch.checks.RuleBook;
import org.egov.fieldwatch.checks.RunContext;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.config.TuningProperties;
import org.egov.fieldwatch.store.CaseStore;
import org.egov.fieldwatch.store.DemoTeam;
import org.egov.fieldwatch.store.FindingStore;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.InOrder;

/** The run loop: load once, make the supervisors, run the checks, and never call a failed run ready. */
class EngineRunnerTest {
    private static final ZoneId ZONE = ZoneId.of("Asia/Kolkata");
    private static final LocalDate DAY = LocalDate.of(2026, 1, 15);
    private static final Instant CLOCK = Instant.parse("2026-01-16T18:30:00Z"); // at speed 0 the day is over at once
    private static final Delivery DELIVERY =
            new Delivery("W-1", "d1/b1/a1/", Instant.parse("2026-01-15T04:00:00Z"), Instant.parse("2026-01-15T10:00:00Z"));
    private static final Finding FINDING = new Finding(rule("R-1"),
            "CMP-1", "W-1", "d1/b1/a1/", DAY, BigDecimal.TEN, BigDecimal.ONE, CLOCK, Map.of());

    private final FieldWatchProperties properties = settings("postgresql://u:p@db.example/x");
    private final CampaignDay day = new CampaignDay(properties, TestSettings.TUNING);
    private final DeliverySource source = mock(DeliverySource.class);
    private final StateRules stateRules = mock(StateRules.class);
    private final RuleBook rules = mock(RuleBook.class);
    private final FindingStore store = mock(FindingStore.class);
    private final CaseStore cases = mock(CaseStore.class);
    private final DemoSupervisors demo = mock(DemoSupervisors.class);
    private final HcmDatabase hcm = mock(HcmDatabase.class);
    private final DemoTeam team = mock(DemoTeam.class, call -> call.getArgument(0)); // no team, so every finding stays
    private final EngineRunner runner = new EngineRunner(properties, source, hcm, day, stateRules, rules, store, cases, demo, team, TestSettings.TUNING);

    /** The clock goes on while the test runs. */
    private static Instant since(Instant time) {
        return argThat(at -> !at.isBefore(time));
    }

    private static Rule rule(String id) {
        return Rule.builder().id(id).version(1).severity("high").enabled(true).build();
    }

    private static FieldWatchProperties settings(String databaseUrl) {
        return new FieldWatchProperties("", ZONE, "aa", "CMP-1", DAY, List.of(), List.of(), 0, 0, databaseUrl);
    }

    @BeforeEach
    void oneFinding() {
        runner.pause = Duration.ZERO;
        when(source.loadDay()).thenReturn(List.of(DELIVERY));
        when(hcm.areas()).thenReturn(Map.of("p1", "d1/b1/a1/", "p2", "d1/b2/a9/"));
        when(rules.enabled()).thenReturn(List.of(FINDING.rule()));
        when(rules.run(any(), any())).thenReturn(List.of(FINDING));
    }

    private List<String> statesAfter(int ticks) {
        List<String> states = new ArrayList<>();
        for (int i = 0; i < ticks; i++) {
            runner.tick();
            states.add(runner.state());
        }
        return states;
    }

    @Test
    void aFailedLoadOrRunIsTriedAgain() {
        when(source.loadDay()).thenThrow(new IllegalStateException("away")).thenReturn(List.of(DELIVERY));
        when(store.save(any(), any())).thenThrow(new IllegalStateException("away")).thenReturn(true);
        assertThat(statesAfter(4)).containsExactly("failed", "failed", "ready", "ready");
        verify(source, times(2)).loadDay();
        verify(rules, times(2)).run(FINDING.rule(), new RunContext(List.of(DELIVERY), "CMP-1", CLOCK, DAY, ZONE));
        verify(store, times(2)).save(eq(FINDING), since(CLOCK));
    }

    @Test
    void theRulesOfTheStateAreThereBeforeTheFirstCheck() {
        runner.tick();
        InOrder order = inOrder(stateRules, rules);
        order.verify(stateRules).refresh();
        order.verify(rules).enabled();
    }

    @Test
    void aFailedLoadGivesTheSharedDatabaseARest() {
        runner.pause = Duration.ofMinutes(1);
        when(source.loadDay()).thenThrow(new IllegalStateException("away"));
        assertThat(statesAfter(3)).containsExactly("failed", "failed", "failed");
        verify(source, times(1)).loadDay();
    }

    /** No new record can come once the day is over, so the rules rest. But an approved rule has to run at once. */
    @Test
    void aChangedRuleRunsWithoutWaitingForTheClock() {
        assertThat(statesAfter(2)).containsExactly("ready", "ready");
        verify(rules, times(1)).run(any(), any());
        Rule changed = FINDING.rule().toBuilder().version(2).build();
        when(rules.enabled()).thenReturn(List.of(changed));
        assertThat(statesAfter(2)).containsExactly("ready", "ready");
        verify(rules, times(1)).run(eq(changed), any());
    }

    /**
     * The rules see the whole first day before the second one is loaded, and once more when its last late record has arrived.
     * A day that cannot be read is tried again.
     */
    @Test
    void theReplayGoesOnWithTheNextDay() {
        LocalDate next = LocalDate.of(2026, 1, 16);
        Instant midnight = Instant.parse("2026-01-15T18:30:00Z");
        Delivery late = new Delivery("W-1", "d1/b1/a1/", Instant.parse("2026-01-15T05:00:00Z"), midnight.plusSeconds(60));
        Delivery later = new Delivery("W-2", "d1/b1/a1/", midnight.plusSeconds(60), midnight.plusSeconds(90));
        when(source.loadDay()).thenReturn(List.of(DELIVERY, late));
        doAnswer(call -> {
            call.<Runnable>getArgument(1).run();
            return null;
        }).when(hcm).about(eq(DAY), any());
        TuningProperties.Engine usual = TestSettings.TUNING.engine();
        TuningProperties tuning = mock(TuningProperties.class);
        when(tuning.engine()).thenReturn(new TuningProperties.Engine(Duration.ZERO, usual.replayLength(), true, List.of(next)));
        CampaignDay days = new CampaignDay(properties, tuning);
        EngineRunner replay = new EngineRunner(properties, source, hcm, days, stateRules, rules, store, cases, demo, team, tuning);
        when(source.loadDay(next)).thenThrow(new IllegalStateException("away")).thenReturn(List.of(later));

        replay.tick();
        assertThat(replay.state()).isEqualTo("failed");
        assertThat(days.day()).isEqualTo(DAY);
        replay.tick();
        assertThat(replay.state()).isEqualTo("ready");
        assertThat(days.day()).isEqualTo(next);
        replay.tick();
        verify(rules, times(1)).run(FINDING.rule(), new RunContext(List.of(DELIVERY), "CMP-1", midnight, DAY, ZONE));
        verify(rules, times(1)).run(FINDING.rule(), new RunContext(List.of(later), "CMP-1", Instant.parse("2026-01-17T18:30:00Z"), next, ZONE));
        verify(rules, times(1)).run(FINDING.rule(), new RunContext(List.of(DELIVERY, late), "CMP-1", CLOCK, DAY, ZONE));
        replay.tick();
        verify(rules, times(3)).run(any(), any());
    }

    @Test
    void oneFailingCheckDoesNotHoldBackTheOthers() {
        Rule broken = rule("R-0");
        when(rules.enabled()).thenReturn(List.of(broken, FINDING.rule()));
        when(rules.run(eq(broken), any())).thenThrow(new IllegalStateException("away")).thenReturn(List.of());
        assertThat(statesAfter(1)).containsExactly("failed");
        verify(store).save(eq(FINDING), since(CLOCK));
        assertThat(statesAfter(1)).containsExactly("ready");
        verify(rules, times(2)).run(eq(broken), any());
    }

    /** The slow check reads first and fails, and the rest that follows blocks the next check. It has to get its turn anyway. */
    @Test
    void aCheckThatAlwaysFailsGoesLastInTheNextRun() {
        Rule slow = rule("R-0");
        when(rules.enabled()).thenReturn(List.of(slow, FINDING.rule()));
        boolean[] resting = {false};
        when(rules.run(eq(slow), any())).thenAnswer(call -> {
            if (resting[0]) throw new HcmDatabase.RestingException();
            resting[0] = true;
            throw new IllegalStateException("canceling statement due to statement timeout");
        });
        when(rules.run(eq(FINDING.rule()), any())).thenAnswer(call -> {
            if (resting[0]) throw new HcmDatabase.RestingException();
            return List.of(FINDING);
        });
        assertThat(statesAfter(2)).containsExactly("failed", "failed");
        verify(store, never()).save(any(), any());
        resting[0] = false; // the minute is over
        assertThat(statesAfter(1)).containsExactly("failed");
        verify(store).save(eq(FINDING), since(CLOCK));
    }

    @Test
    void aDayWithoutDeliveriesIsAnErrorNotAQuietDay() {
        when(source.loadDay()).thenReturn(List.of());
        assertThat(statesAfter(1)).containsExactly("failed");
        assertThat(day.isLoaded()).isFalse();
        verifyNoInteractions(demo);
    }

    @Test
    void supervisorsAreMadeBeforeTheFirstFlag() {
        doThrow(new IllegalStateException("away")).doNothing().when(demo).seed(any(), any());
        assertThat(statesAfter(1)).containsExactly("failed");
        assertThat(day.isLoaded()).isFalse();
        verify(store, never()).save(any(), any());

        assertThat(statesAfter(1)).containsExactly("ready");
        InOrder order = inOrder(demo, store);
        order.verify(demo, times(2)).seed(eq(List.of("d1/b1/a1/")), argThat(areas -> areas.contains("d1/b2/a9/")));
        order.verify(store).save(eq(FINDING), since(CLOCK));
    }

    @Test
    void aLostFlagStoreIsNotCalledReady() {
        assertThat(statesAfter(1)).containsExactly("ready");
        doThrow(new IllegalStateException("no such table")).when(store).checkAvailable();
        assertThat(statesAfter(1)).containsExactly("failed");
        doNothing().when(store).checkAvailable();
        assertThat(statesAfter(1)).containsExactly("ready");
        verify(source, times(1)).loadDay();
    }

    @Test
    void waitsQuietlyUntilADatabaseIsSet() {
        EngineRunner idle = new EngineRunner(settings(""), source, hcm, day, stateRules, rules, store, cases, demo, team, TestSettings.TUNING);
        idle.tick();
        assertThat(idle.state()).isEqualTo("not_configured");
        verify(source, never()).loadDay();
    }

    @Test
    void theRestIsForLoadingTheDayNotForACheckThatFailed() {
        runner.pause = Duration.ofMinutes(1);
        when(rules.run(any(), any())).thenThrow(new IllegalStateException("away")).thenReturn(List.of(FINDING));
        assertThat(statesAfter(2)).containsExactly("failed", "ready");
        verify(source, times(1)).loadDay();
    }
}
