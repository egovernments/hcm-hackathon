package org.egov.fieldwatch.engine;

import org.egov.fieldwatch.TestSettings;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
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
import org.egov.fieldwatch.auth.DemoSupervisors;
import org.egov.fieldwatch.checks.Delivery;
import org.egov.fieldwatch.checks.Finding;
import org.egov.fieldwatch.checks.Rule;
import org.egov.fieldwatch.checks.RuleBook;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.store.FindingStore;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.InOrder;

/** The run loop: load once, make the supervisors, run the checks, and never call a failed run ready. */
class EngineRunnerTest {
    private static final ZoneId ZONE = ZoneId.of("Asia/Kolkata");
    private static final LocalDate DAY = LocalDate.of(2026, 1, 15);
    private static final Instant CLOCK = Instant.parse("2026-01-16T18:30:00Z"); // at speed 0 it stands at the end of the replay
    private static final Delivery DELIVERY =
            new Delivery("W-1", "d1/b1/a1/", Instant.parse("2026-01-15T04:00:00Z"), Instant.parse("2026-01-15T10:00:00Z"));
    private static final Finding FINDING = new Finding(new Rule("R-1", 1, "c", "t", "high", Map.of(), "", "", true),
            "CMP-1", "W-1", "d1/b1/a1/", DAY, BigDecimal.TEN, BigDecimal.ONE, CLOCK, Map.of());

    private final FieldWatchProperties properties = settings("postgresql://u:p@db.example/x");
    private final CampaignDay day = new CampaignDay(properties, TestSettings.TUNING);
    private final DeliverySource source = mock(DeliverySource.class);
    private final RuleBook rules = mock(RuleBook.class);
    private final FindingStore store = mock(FindingStore.class);
    private final DemoSupervisors demo = mock(DemoSupervisors.class);
    private final HcmDatabase hcm = mock(HcmDatabase.class);
    private final EngineRunner runner = new EngineRunner(properties, source, hcm, day, rules, store, demo, TestSettings.TUNING);

    private static FieldWatchProperties settings(String databaseUrl) {
        return new FieldWatchProperties("", ZONE, "aa", "CMP-1", DAY, List.of(), List.of(), 0, 0, databaseUrl);
    }

    @BeforeEach
    void oneFinding() {
        runner.pause = Duration.ZERO;
        when(source.loadDay()).thenReturn(List.of(DELIVERY));
        when(hcm.areas()).thenReturn(Map.of("p1", "d1/b1/a1/", "p2", "d1/b2/a9/"));
        when(rules.enabled()).thenReturn(List.of(FINDING.rule()));
        when(rules.run(any(), any(), any(), any())).thenReturn(List.of(FINDING));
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
        verify(rules, times(2)).run(FINDING.rule(), List.of(DELIVERY), "CMP-1", ZONE);
        verify(store, times(2)).save(FINDING, CLOCK);
    }

    @Test
    void aFailedLoadGivesTheSharedDatabaseARest() {
        runner.pause = Duration.ofMinutes(1);
        when(source.loadDay()).thenThrow(new IllegalStateException("away"));
        assertThat(statesAfter(3)).containsExactly("failed", "failed", "failed");
        verify(source, times(1)).loadDay();
    }

    @Test
    void oneFailingCheckDoesNotHoldBackTheOthers() {
        Rule broken = new Rule("R-0", 1, "b", "t", "high", Map.of(), "", "", true);
        when(rules.enabled()).thenReturn(List.of(broken, FINDING.rule()));
        when(rules.run(eq(broken), any(), any(), any())).thenThrow(new IllegalStateException("away")).thenReturn(List.of());
        assertThat(statesAfter(1)).containsExactly("failed");
        verify(store).save(FINDING, CLOCK);
        assertThat(statesAfter(1)).containsExactly("ready");
        verify(rules, times(2)).run(eq(broken), any(), any(), any());
    }

    /** The slow check reads first and fails, and the rest that follows blocks the next check. It has to get its turn anyway. */
    @Test
    void aCheckThatAlwaysFailsGoesLastInTheNextRun() {
        Rule slow = new Rule("R-0", 1, "b", "t", "high", Map.of(), "", "", true);
        when(rules.enabled()).thenReturn(List.of(slow, FINDING.rule()));
        boolean[] resting = {false};
        when(rules.run(eq(slow), any(), any(), any())).thenAnswer(call -> {
            if (resting[0]) throw new HcmDatabase.RestingException();
            resting[0] = true;
            throw new IllegalStateException("canceling statement due to statement timeout");
        });
        when(rules.run(eq(FINDING.rule()), any(), any(), any())).thenAnswer(call -> {
            if (resting[0]) throw new HcmDatabase.RestingException();
            return List.of(FINDING);
        });
        assertThat(statesAfter(2)).containsExactly("failed", "failed");
        verify(store, never()).save(any(), any());
        resting[0] = false; // the minute is over
        assertThat(statesAfter(1)).containsExactly("failed");
        verify(store).save(FINDING, CLOCK);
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
        order.verify(store).save(FINDING, CLOCK);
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
        EngineRunner idle = new EngineRunner(settings(""), source, hcm, day, rules, store, demo, TestSettings.TUNING);
        idle.tick();
        assertThat(idle.state()).isEqualTo("not_configured");
        verify(source, never()).loadDay();
    }

    @Test
    void theRestIsForLoadingTheDayNotForACheckThatFailed() {
        runner.pause = Duration.ofMinutes(1);
        when(rules.run(any(), any(), any(), any())).thenThrow(new IllegalStateException("away")).thenReturn(List.of(FINDING));
        assertThat(statesAfter(2)).containsExactly("failed", "ready");
        verify(source, times(1)).loadDay();
    }
}
