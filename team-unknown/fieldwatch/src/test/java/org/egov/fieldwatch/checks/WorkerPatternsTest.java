package org.egov.fieldwatch.checks;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Arrays;
import java.util.List;
import org.egov.fieldwatch.checks.WorkerPatterns.WorkerPattern;
import org.egov.fieldwatch.checks.signals.WorkerDays;
import org.egov.fieldwatch.checks.signals.WorkerDeliveries;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.Resource;

/** New patterns and rules come from configuration alone. */
class WorkerPatternsTest {
    private static final ZoneId INDIA = ZoneId.of("Asia/Kolkata");
    private static final Instant NINE = Instant.parse("2026-01-15T03:30:00Z"); // 09:00 in India
    private final RuleRunner runner = new RuleRunner(List.of(new WorkerDays(), new WorkerDeliveries()));

    private WorkerPatterns load(Resource file) throws IOException {
        return new WorkerPatterns(new ObjectMapper().setPropertyNamingStrategy(PropertyNamingStrategies.SNAKE_CASE), runner, new RuleValidator(runner), file, 3);
    }

    private WorkerPatterns load(String yaml) throws IOException {
        return load(new ByteArrayResource(("patterns:\n" + yaml).getBytes(StandardCharsets.UTF_8)));
    }

    private static RunContext atMinutes(int... minutes) {
        List<Delivery> day = Arrays.stream(minutes).mapToObj(m -> NINE.plusSeconds(60L * m)).map(t -> new Delivery("W-1", "a/", t, t)).toList();
        return WorkerPatterns.wholeDay(day, "c", LocalDate.parse("2026-01-15"), INDIA);
    }

    @Test
    void aPatternOfOurOwnBecomesARuleThatRuns() throws IOException {
        WorkerPattern pattern = load("""
                - id: R-LUNCH-01
                  signal: worker_day
                  metric: longest_gap_minutes
                  title: Long pause
                  meaning: longest pause in minutes
                  explanation: "{measured} minutes. The limit is {threshold}."
                  innocent_reason: A long way to the next village.
                """).all().get(0);
        Rule rule = pattern.rule("low", 120);
        assertThat(rule.params()).as("the same short days as the analysis").containsEntry("min_deliveries", 3);
        assertThat(runner.run(rule, atMinutes(0, 10, 240))).singleElement().satisfies(f -> assertThat(f.measured().intValue()).isEqualTo(230));
        assertThat(runner.run(rule, atMinutes(0, 10, 130))).as("120 is not above 120").isEmpty();
    }

    @Test
    void theRealFileLoads() throws IOException {
        assertThat(load(new ClassPathResource("rules.yaml")).all()).hasSizeGreaterThanOrEqualTo(6);
    }

    @Test
    void aMistakeInTheFileIsFoundAtStart() throws IOException {
        String good = "- {id: R-OK-01, signal: worker_day, metric: areas, title: t, meaning: m, explanation: e, innocent_reason: i}";
        assertThat(load(good).all()).hasSize(1);
        for (String[] change : new String[][] {{"areas", "magic"}, {"worker_day", "magic"}, {"R-OK-01", "OK"}, {"meaning: m, ", ""}, {"title: t, ", ""},
                {"metric: areas", "metric: areas, params: {window_minutes: 0}"}}) {
            assertThatThrownBy(() -> load(good.replace(change[0], change[1]))).as(change[1]).isInstanceOf(IllegalStateException.class);
        }
        assertThatThrownBy(() -> load(good + "\n" + good)).hasMessageContaining("another pattern");
    }
}
