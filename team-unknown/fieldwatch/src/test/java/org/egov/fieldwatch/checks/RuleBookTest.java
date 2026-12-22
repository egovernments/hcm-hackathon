package org.egov.fieldwatch.checks;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.tuple;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import java.io.IOException;
import java.io.InputStream;
import java.time.Instant;
import java.time.ZoneId;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import org.yaml.snakeyaml.Yaml;

/** The real rules.yaml. Checks that need more data than the deliveries are stand-ins here and have their own tests. */
class RuleBookTest {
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
        assertThatThrownBy(() -> new RuleBook(List.of(), mapper)).isInstanceOf(IllegalStateException.class)
                .hasMessageMatching("No check named \\S+ for rule \\S+");
    }

    @Test
    void everyRuleHasWhatTheFlagCardShows() throws IOException {
        List<Rule> rules = realRules().rules();
        assertThat(rules).extracting(Rule::id).doesNotHaveDuplicates();
        assertThat(rules).allSatisfy(r -> {
            assertThat(r.severity()).isIn("high", "medium", "low");
            assertThat(r.title()).isNotBlank();
            assertThat(r.explanation()).contains("{measured}");
            assertThat(r.innocentReason()).isNotBlank();
        });
    }

    private RuleBook realRules() throws IOException {
        Map<String, Check> checks = new HashMap<>(Map.of("delivery_rate", new DeliveryRateCheck(), "outside_hours", new OutsideHoursCheck()));
        try (InputStream in = getClass().getResourceAsStream("/rules.yaml")) {
            for (Rule rule : mapper.convertValue(new Yaml().load(in), Rule[].class)) {
                checks.computeIfAbsent(rule.check(), RuleBookTest::findsNothing);
            }
        }
        return new RuleBook(List.copyOf(checks.values()), mapper);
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
