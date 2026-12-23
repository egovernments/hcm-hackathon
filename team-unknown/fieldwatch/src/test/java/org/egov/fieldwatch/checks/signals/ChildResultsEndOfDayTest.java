package org.egov.fieldwatch.checks.signals;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.util.List;
import java.util.Set;
import org.egov.fieldwatch.TestRules;
import org.egov.fieldwatch.checks.Finding;
import org.egov.fieldwatch.checks.Visit;
import org.egov.fieldwatch.checks.Visit.Result;
import org.egov.fieldwatch.engine.VisitSource;
import org.junit.jupiter.api.Test;

class ChildResultsEndOfDayTest {
    @Test
    void waitsUntilTheDayIsOver() {
        Instant midnight = Instant.parse("2026-01-15T18:30:00Z"), noon = Instant.parse("2026-01-15T06:30:00Z");
        Visit first = new Visit("A", "c1", "c1", "d1/b1/a1/", Result.GIVEN, Set.of(ChildResultsTest.SPAQ1), 1, 1, false, noon, noon);
        VisitSource source = mock(VisitSource.class);
        assertThat(run(source, midnight.minusSeconds(1))).isEmpty();
        verifyNoInteractions(source);

        when(source.visits()).thenReturn(List.of(first, first));
        assertThat(run(source, midnight)).hasSize(1);
    }

    private static List<Finding> run(VisitSource source, Instant now) {
        return TestRules.run(new ChildResults(source), ChildResultsTest.RULE, "c1", List.of(), now, ChildResultsTest.DAY, ChildResultsTest.ZONE);
    }
}
