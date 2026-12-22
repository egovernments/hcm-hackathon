package org.egov.fieldwatch.alerts;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.time.Instant;
import org.egov.fieldwatch.engine.CampaignDay;
import org.egov.fieldwatch.store.FindingStore;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.InOrder;

class AlertRunnerTest {
    private static final Instant CAMPAIGN = Instant.parse("2026-01-16T18:30:00Z");
    private final CampaignDay day = mock(CampaignDay.class);
    private final FindingStore store = mock(FindingStore.class);
    private final AlertSender sender = mock(AlertSender.class);
    private final AlertRunner runner = new AlertRunner(day, store, sender);

    @Test
    void dueTimesFollowTheCampaignAndRetriesFollowRealTime() {
        when(day.isLoaded()).thenReturn(true);
        when(day.now()).thenReturn(CAMPAIGN);
        Instant before = Instant.now();
        runner.tick();
        ArgumentCaptor<Instant> real = ArgumentCaptor.forClass(Instant.class);
        InOrder order = inOrder(store, sender);
        order.verify(store).escalate(CAMPAIGN);
        order.verify(sender).send(eq(CAMPAIGN), real.capture());
        assertThat(real.getValue()).isBetween(before, Instant.now());
    }

    @Test
    void waitsForTheDay() {
        runner.tick();
        verifyNoInteractions(store, sender);
    }

    @Test
    void oneFailedRunDoesNotStopTheNext() {
        when(day.isLoaded()).thenReturn(true);
        when(day.now()).thenReturn(CAMPAIGN);
        when(store.escalate(any())).thenThrow(new IllegalStateException("away"));
        assertThatCode(runner::tick).doesNotThrowAnyException();
    }
}
