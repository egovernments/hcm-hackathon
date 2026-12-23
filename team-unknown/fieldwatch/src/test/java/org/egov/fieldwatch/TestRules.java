package org.egov.fieldwatch;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Arrays;
import java.util.List;
import org.egov.fieldwatch.checks.Condition;
import org.egov.fieldwatch.checks.Delivery;
import org.egov.fieldwatch.checks.Finding;
import org.egov.fieldwatch.checks.Rule;
import org.egov.fieldwatch.checks.RuleRunner;
import org.egov.fieldwatch.checks.RunContext;
import org.egov.fieldwatch.checks.Signal;
import org.springframework.core.io.ClassPathResource;
import org.yaml.snakeyaml.Yaml;

/** The real rules of rules.yaml, and one signal run by the real RuleRunner, for tests without Spring. */
public final class TestRules {
    private static final List<Rule> REAL = read();

    private TestRules() {}

    public static List<Rule> all() {
        return REAL;
    }

    public static Rule real(String id) {
        return REAL.stream().filter(r -> r.id().equals(id)).findFirst().orElseThrow();
    }

    /** The same rule with another limit for one of its conditions. */
    public static Rule withLimit(Rule rule, String metric, int limit) {
        List<Condition> when = rule.when().stream()
                .map(c -> c.metric().equals(metric) ? new Condition(metric, c.op(), BigDecimal.valueOf(limit), c.subject()) : c).toList();
        return rule.toBuilder().when(when).build();
    }

    public static List<Finding> run(Signal signal, Rule rule, String campaign, List<Delivery> arrived, Instant now, LocalDate day, ZoneId zone) {
        return new RuleRunner(List.of(signal)).run(rule, new RunContext(arrived, campaign, now, day, zone));
    }

    private static List<Rule> read() {
        ObjectMapper mapper = new ObjectMapper().setPropertyNamingStrategy(PropertyNamingStrategies.SNAKE_CASE);
        try (InputStream in = new ClassPathResource("rules.yaml").getInputStream()) {
            return Arrays.asList(mapper.convertValue(new Yaml().load(in), Rule[].class));
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }
}
