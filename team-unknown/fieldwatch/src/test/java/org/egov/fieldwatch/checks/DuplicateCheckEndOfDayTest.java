package org.egov.fieldwatch.checks;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.util.List;
import java.util.Set;
import org.egov.fieldwatch.checks.Visit.Result;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.engine.CampaignDay;
import org.egov.fieldwatch.engine.VisitSource;
import org.junit.jupiter.api.Test;

class DuplicateCheckEndOfDayTest {
    @Test
    void waitsUntilTheDayIsOver() {
        Instant midnight = Instant.parse("2026-01-15T18:30:00Z"), noon = Instant.parse("2026-01-15T06:30:00Z");
        Visit first = new Visit("A", "c1", "c1", "d1/b1/a1/", Result.GIVEN, Set.of(DuplicateCheckTest.SPAQ1), 1, 1, false, noon, noon);
        VisitSource source = mock(VisitSource.class);
        CampaignDay day = mock(CampaignDay.class);
        var properties = new FieldWatchProperties("", DuplicateCheckTest.ZONE, "aa", "c1", DuplicateCheckTest.DAY, List.of(), List.of(), 0, 0, "");
        DuplicateCheck check = new DuplicateCheck(source, day, properties);

        when(day.now()).thenReturn(midnight.minusSeconds(1));
        assertThat(check.run(List.of(), DuplicateCheckTest.RULE, "c1", DuplicateCheckTest.ZONE)).isEmpty();
        verifyNoInteractions(source);

        when(source.visits()).thenReturn(List.of(first, first));
        when(day.now()).thenReturn(midnight);
        assertThat(check.run(List.of(), DuplicateCheckTest.RULE, "c1", DuplicateCheckTest.ZONE)).hasSize(1);
    }
}
