package org.egov.fieldwatch.ai;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import org.egov.fieldwatch.api.RuleService;
import org.egov.fieldwatch.checks.RuleBook;
import org.egov.fieldwatch.checks.RuleValidator;
import org.egov.fieldwatch.checks.WorkerPatterns;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.engine.CampaignDay;
import org.egov.fieldwatch.engine.CampaignHistory;
import org.junit.jupiter.api.Test;

/** FIELDWATCH_LEARNING_RUN_AT_START: the engine starts the analysis once by itself, and only for a campaign never analysed. */
class LearningAtStartTest {
    final RuleSuggestions store = mock(RuleSuggestions.class);
    final CampaignDay day = mock(CampaignDay.class);
    static final java.util.function.Function<Boolean, LearningProperties> SETTINGS =
            atStart -> new LearningProperties(30, 30, 5, 3, 80, atStart, 0, 30, 2, 1.5, 10, List.of(), List.of("OTHER"));

    RuleLearning learning(boolean runAtStart) {
        return new RuleLearning(SETTINGS.apply(runAtStart), mock(FieldWatchProperties.class), mock(LearningModel.class),
                store, mock(RuleMemory.class), mock(RuleBook.class), mock(WorkerPatterns.class), mock(RuleService.class), mock(RuleValidator.class),
                day, mock(CampaignHistory.class), mock(UsualDays.class), new ObjectMapper());
    }

    @Test
    void offByDefault() {
        when(day.isLoaded()).thenReturn(true);
        learning(false).startAtStart();
        verify(store, never()).start(anyString(), any());
    }

    @Test
    void waitsForTheDayThenStartsOnceAsTheEngine() {
        RuleLearning learning = learning(true);
        when(store.lastRun()).thenReturn(Optional.empty());
        when(store.start(anyString(), any(Instant.class))).thenReturn(Optional.of(1L));
        learning.startAtStart();
        verify(store, never()).start(anyString(), any());
        when(day.isLoaded()).thenReturn(true);
        learning.startAtStart();
        learning.startAtStart();
        verify(store, times(1)).start(eq(RuleLearning.SYSTEM), any(Instant.class));
    }

    @Test
    void aCampaignAnalysedBeforeIsLeftAlone() {
        RuleLearning learning = learning(true);
        when(day.isLoaded()).thenReturn(true);
        when(store.lastRun()).thenReturn(Optional.of(mock(RuleSuggestions.Run.class)));
        learning.startAtStart();
        verify(store, never()).start(anyString(), any());
    }
}
