package org.egov.fieldwatch.alerts;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.time.LocalDate;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.engine.AreaNames;
import org.egov.fieldwatch.engine.CampaignDay;
import org.junit.jupiter.api.Test;

class SummaryRunnerTest {
    private static final Instant NOW = Instant.parse("2026-01-15T13:30:00Z");
    private final CampaignDay day = mock(CampaignDay.class);
    private final FieldWatchProperties properties = mock(FieldWatchProperties.class);
    private final AreaNames names = mock(AreaNames.class);
    private final SummarySender sender = mock(SummarySender.class);
    private final SummaryRunner runner = new SummaryRunner(day, properties, names, sender);

    @Test
    void waitsUntilAReplayedDayIsLoaded() {
        when(names.isSettled()).thenReturn(true);
        when(properties.day()).thenReturn(LocalDate.of(2026, 1, 15));
        runner.tick();
        verifyNoInteractions(sender);
    }

    @Test
    void waitsForTheNamesInTheEmail() {
        when(day.now()).thenReturn(NOW);
        runner.tick();
        verifyNoInteractions(sender);
    }

    @Test
    void withoutAReplayedDayItRunsAndAFailureDoesNotStopTheNext() {
        when(names.isSettled()).thenReturn(true);
        when(day.now()).thenReturn(NOW);
        when(sender.send(any(), any())).thenThrow(new IllegalStateException("away"));
        assertThatCode(runner::tick).doesNotThrowAnyException();
        verify(sender).send(eq(NOW), any());
    }
}
