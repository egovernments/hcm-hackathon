package org.egov.fieldwatch.checks;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.ZoneId;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import org.egov.fieldwatch.checks.WorkerPatterns.WorkerPattern;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.ClassPathResource;

/** New patterns and rules come from configuration alone. */
class WorkerPatternsTest {
    private static final ZoneId INDIA = ZoneId.of("Asia/Kolkata");
    private static final Instant NINE = Instant.parse("2026-01-15T03:30:00Z"); // 09:00 in India
    private final ObjectMapper mapper = new ObjectMapper().setPropertyNamingStrategy(PropertyNamingStrategies.SNAKE_CASE);

    private static List<Delivery> atMinutes(int... minutes) {
        return Arrays.stream(minutes).mapToObj(m -> NINE.plusSeconds(60L * m)).map(t -> new Delivery("W-1", "a/", t, t)).toList();
    }

    private static int measure(Map<String, Object> params, List<Delivery> day) {
        Rule rule = new Rule("L-X", 1, WorkerPatternCheck.NAME, "t", "low", params, "e", "i", true);
        return WorkerMeasure.in(rule).of(day, rule, INDIA);
    }

    private WorkerPatterns load(String yaml) throws IOException {
        return new WorkerPatterns(mapper, new ByteArrayResource(yaml.getBytes(StandardCharsets.UTF_8)));
    }

    @Test
    void everyBuildingBlockCounts() {
        List<Delivery> day = atMinutes(0, 10, 20, 30, 45, 240);
        assertThat(measure(Map.of("measure", "deliveries"), day)).isEqualTo(6);
        assertThat(measure(Map.of("measure", "areas"), day)).isEqualTo(1);
        assertThat(measure(Map.of("measure", "span_hours"), day)).isEqualTo(4);
        assertThat(measure(Map.of("measure", "longest_gap_minutes"), day)).isEqualTo(195);
        assertThat(measure(Map.of("measure", "even_gaps_pct"), day)).isEqualTo(50);
        assertThat(measure(Map.of("measure", "most_in_window", "window_minutes", 20), day)).as("20 minutes later is outside").isEqualTo(2);
        assertThat(measure(Map.of("measure", "most_in_window", "window_minutes", 21), day)).isEqualTo(3);
        assertThat(measure(Map.of("measure", "last_window_pct", "window_minutes", 60), day)).isEqualTo(16);
        assertThat(measure(Map.of("measure", "between_hours_pct", "from_hour", 9, "to_hour", 10), day)).isEqualTo(83);
        assertThat(measure(Map.of("measure", "longest_gap_minutes"), atMinutes(5))).isZero();
        assertThat(measure(Map.of("measure", "even_gaps_pct"), atMinutes(5))).isZero();
    }

    @Test
    void aPatternOfOurOwnBecomesARuleThatRuns() throws IOException {
        WorkerPattern pattern = load("""
                - id: L-LUNCH-01
                  title: Long pause
                  meaning: longest pause in minutes
                  params: {measure: longest_gap_minutes}
                  explanation: "{measured} minutes. The limit is {threshold}."
                  innocent_reason: A long way to the next village.
                """).all().get(0);
        Rule rule = pattern.rule("low", 120, 3);
        List<Finding> found = new WorkerPatternCheck().run(atMinutes(0, 10, 240), rule, "c", INDIA);
        assertThat(found).singleElement().satisfies(f -> assertThat(f.measured().intValue()).isEqualTo(230));
        assertThat(new WorkerPatternCheck().run(atMinutes(0, 10, 130), rule, "c", INDIA)).as("120 is not above 120").isEmpty();
    }

    @Test
    void theRealFileLoads() throws IOException {
        assertThat(new WorkerPatterns(mapper, new ClassPathResource("patterns.yaml")).all()).hasSizeGreaterThanOrEqualTo(6);
    }

    @Test
    void aMistakeInTheFileIsFoundAtStart() {
        String start = "- {title: t, meaning: m, explanation: e, innocent_reason: i, ";
        for (String bad : List.of("id: L-1, params: {measure: magic}}", "id: L-1, params: {measure: most_in_window}}",
                "id: L-1, params: {measure: most_in_window, window_minutes: 0}}", "id: L-1}", "id: R-1, params: {measure: areas}}")) {
            assertThatThrownBy(() -> load(start + bad)).as(bad).isInstanceOf(IllegalStateException.class);
        }
        assertThatThrownBy(() -> load("- {id: L-1, params: {measure: areas}}")).hasMessageContaining("title");
    }
}
