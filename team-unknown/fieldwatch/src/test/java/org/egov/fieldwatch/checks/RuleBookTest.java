package org.egov.fieldwatch.checks;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.tuple;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import java.io.IOException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Random;
import java.util.stream.IntStream;
import org.egov.fieldwatch.TestRules;
import org.egov.fieldwatch.TestSettings;
import org.egov.fieldwatch.checks.signals.AgeChanges;
import org.egov.fieldwatch.checks.signals.AreaCoverages;
import org.egov.fieldwatch.checks.signals.ChildResults;
import org.egov.fieldwatch.checks.signals.LeftoverStock;
import org.egov.fieldwatch.checks.signals.OpenShipments;
import org.egov.fieldwatch.checks.signals.StoreCounts;
import org.egov.fieldwatch.checks.signals.WorkerDeliveries;
import org.egov.fieldwatch.checks.signals.WorkerSpots;
import org.egov.fieldwatch.checks.signals.WorkerStock;
import org.egov.fieldwatch.checks.signals.WorkerSyncs;
import org.egov.fieldwatch.engine.AgeChangeSource;
import org.egov.fieldwatch.engine.CoverageSource;
import org.egov.fieldwatch.engine.SpotSource;
import org.egov.fieldwatch.engine.StockSource;
import org.egov.fieldwatch.engine.SyncSource;
import org.egov.fieldwatch.engine.VisitSource;
import org.egov.fieldwatch.engine.WarehouseSource;
import org.egov.fieldwatch.store.RuleStore;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;

/** The real rules.yaml on every real signal. The sources behind the signals are empty here and have their own tests. */
class RuleBookTest {
    private static final ClassPathResource RULES = new ClassPathResource("rules.yaml");
    private static final ZoneId INDIA = ZoneId.of("Asia/Kolkata");
    private final ObjectMapper mapper = new ObjectMapper().setPropertyNamingStrategy(PropertyNamingStrategies.SNAKE_CASE);

    static RuleRunner realRunner() {
        StockSource stock = mock(StockSource.class);
        return new RuleRunner(List.of(new WorkerDeliveries(), new WorkerSpots(mock(SpotSource.class)), new AgeChanges(mock(AgeChangeSource.class)),
                new WorkerStock(stock), new LeftoverStock(stock), new OpenShipments(stock), new StoreCounts(mock(WarehouseSource.class)),
                new WorkerSyncs(mock(SyncSource.class)), new AreaCoverages(mock(CoverageSource.class), TestSettings.TUNING),
                new ChildResults(mock(VisitSource.class))));
    }

    private RuleBook book(RuleRunner runner) throws IOException {
        RuleStore store = mock(RuleStore.class);
        when(store.active()).thenReturn(TestRules.all().stream().filter(Rule::enabled).toList());
        return new RuleBook(runner, new RuleValidator(runner), store, mapper, RULES);
    }

    @Test
    void theDeliveryRulesRunWithTheirRealLimits() throws IOException {
        Instant eleven = Instant.parse("2026-01-15T17:30:00Z"); // 23:00 in India
        List<Delivery> late = IntStream.range(0, 60).mapToObj(i -> eleven.plusSeconds(i * 5L))
                .map(at -> new Delivery("W-1", "d1/b1/a1/", at, at)).toList();
        assertThat(findings(book(realRunner()), late)).extracting(f -> f.rule().id(), f -> f.measured().intValue())
                .containsExactlyInAnyOrder(tuple("R-RATE-01", 60), tuple("R-HOURS-01", 60));
    }

    @Test
    void refusesToStartWhenARuleThatIsOnCannotRun() {
        assertThatThrownBy(() -> book(new RuleRunner(List.of()))).isInstanceOf(IllegalStateException.class)
                .hasMessageMatching("Rule \\S+ cannot run: There is no signal named \\S+");
    }

    @Test
    void everyRuleHasWhatTheFlagCardShows() throws IOException {
        List<Rule> rules = book(realRunner()).rules();
        assertThat(rules).isNotEmpty().extracting(Rule::id).doesNotHaveDuplicates();
        assertThat(rules).allSatisfy(r -> {
            assertThat(r.severity()).isIn("high", "medium", "low");
            assertThat(r.title()).isNotBlank();
            assertThat(r.explanation()).contains("{measured}");
            assertThat(r.innocentReason()).isNotBlank();
        });
    }

    /** The database gives rows in any order, so the order must not change who is flagged, for how much, or since when. */
    @Test
    void theOrderOfTheRecordsDoesNotMatter() throws IOException {
        RuleBook book = book(realRunner());
        Instant evening = Instant.parse("2026-01-15T16:20:00Z"); // 21:50 in India, so the burst runs past 22:00
        List<Delivery> records = new ArrayList<>();
        for (int i = 0; i < 90; i++) {
            Instant at = evening.plusSeconds(i * 10L);
            records.add(new Delivery("W-" + i % 2, "d1/b1/a" + i % 3 + "/", at, at.plusSeconds(60)));
        }
        List<List<Object>> first = run(book, records);
        assertThat(first).hasSize(4);
        for (int seed = 0; seed < 20; seed++) {
            Collections.shuffle(records, new Random(seed));
            assertThat(run(book, records)).as("seed %d", seed).containsExactlyInAnyOrderElementsOf(first);
        }
    }

    private static List<List<Object>> run(RuleBook book, List<Delivery> records) {
        return findings(book, records).stream()
                .map(f -> List.<Object>of(f.fingerprint(), f.measured(), f.areaPath(), f.eventAt(), f.evidence())).toList();
    }

    private static List<Finding> findings(RuleBook book, List<Delivery> records) {
        RunContext evening = new RunContext(records, "c1", Instant.parse("2026-01-15T18:00:00Z"), LocalDate.of(2026, 1, 15), INDIA);
        return book.enabled().stream().flatMap(rule -> book.run(rule, evening).stream()).toList();
    }
}
