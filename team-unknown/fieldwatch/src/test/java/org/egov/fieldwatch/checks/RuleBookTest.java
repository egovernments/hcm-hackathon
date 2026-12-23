package org.egov.fieldwatch.checks;

import org.springframework.core.io.ClassPathResource;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.tuple;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import java.io.IOException;
import java.io.InputStream;
import java.time.Instant;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import org.yaml.snakeyaml.Yaml;

/** The real rules.yaml. Checks that need more data than the deliveries are stand-ins here and have their own tests. */
class RuleBookTest {
    private static final ClassPathResource RULES = new ClassPathResource("rules.yaml");
    private final ObjectMapper mapper = new ObjectMapper().setPropertyNamingStrategy(PropertyNamingStrategies.SNAKE_CASE);

    @Test
    void theDeliveryRulesRunWithTheirRealLimits() throws IOException {
        RuleBook book = realRules();
        Instant eleven = Instant.parse("2026-01-15T17:30:00Z"); // 23:00 in India
        List<Delivery> late = IntStream.range(0, 60).mapToObj(i -> eleven.plusSeconds(i * 5L))
                .map(at -> new Delivery("W-1", "d1/b1/a1/", at, at)).toList();
        List<Finding> findings = book.enabled().stream().flatMap(rule -> book.run(rule, late, "c1", ZoneId.of("Asia/Kolkata")).stream()).toList();
        assertThat(findings).extracting(f -> f.rule().id(), f -> f.measured().intValue())
                .containsExactlyInAnyOrder(tuple("R-RATE-01", 60), tuple("R-HOURS-01", 60));
    }

    @Test
    void refusesToStartWhenARuleThatIsOnHasNoCheck() {
        assertThatThrownBy(() -> new RuleBook(List.of(), mapper, RULES)).isInstanceOf(IllegalStateException.class)
                .hasMessageMatching("No check named \\S+ for rule \\S+");
    }

    @Test
    void everyRuleHasWhatTheFlagCardShows() throws IOException {
        List<Rule> rules = realRules().rules();
        assertThat(rules).isNotEmpty().extracting(Rule::id).doesNotHaveDuplicates();
        assertThat(rules).allSatisfy(r -> {
            assertThat(r.severity()).isIn("high", "medium", "low");
            assertThat(r.title()).isNotBlank();
            assertThat(r.explanation()).contains("{measured}");
            assertThat(r.innocentReason()).isNotBlank();
        });
    }

    @Test
    void everyNumberInAnExplanationCanBeFilledIn() throws IOException {
        assertThat(realRules().rules()).allSatisfy(r -> {
            String filled = r.explanation().replace("{measured}", "7").replace("{threshold}", "5");
            for (String param : r.params().keySet()) filled = filled.replace("{" + param + "}", "1");
            assertThat(filled).as(r.id()).doesNotContain("{", "}");
        });
    }

    /** The database gives rows in any order, so the order must not change who is flagged, for how much, or since when. */
    @Test
    void theOrderOfTheRecordsDoesNotMatter() throws IOException {
        RuleBook book = realRules();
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
        return book.enabled().stream().flatMap(rule -> book.run(rule, records, "c1", ZoneId.of("Asia/Kolkata")).stream())
                .map(f -> List.<Object>of(f.fingerprint(), f.measured(), f.areaPath(), f.eventAt(), f.evidence())).toList();
    }

    private RuleBook realRules() throws IOException {
        Map<String, Check> checks = new HashMap<>(Map.of("delivery_rate", new DeliveryRateCheck(), "outside_hours", new OutsideHoursCheck()));
        try (InputStream in = getClass().getResourceAsStream("/rules.yaml")) {
            for (Rule rule : mapper.convertValue(new Yaml().load(in), Rule[].class)) {
                checks.computeIfAbsent(rule.check(), RuleBookTest::findsNothing);
            }
        }
        return new RuleBook(List.copyOf(checks.values()), mapper, RULES);
    }

    private static Check findsNothing(String name) {
        return new Check() {
            @Override
            public String name() {
                return name;
            }

            @Override
            public List<Finding> run(List<Delivery> deliveries, Rule rule, String campaign, ZoneId zone) {
                return List.of();
            }
        };
    }
}
