package org.egov.fieldwatch.checks;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.io.InputStream;
import java.time.ZoneId;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.yaml.snakeyaml.Yaml;

/**
 * Loads rules.yaml and runs the enabled rules. Refuses to start if an enabled rule has no check.
 * A version approved in the app is kept in rule_version and is used instead of the one in rules.yaml when it is newer.
 */
@Component
public class RuleBook {
    private final List<Rule> rules;
    private final Map<String, Check> checks;
    private final ObjectMapper mapper;
    private final JdbcClient db;

    RuleBook(List<Check> checks, ObjectMapper mapper, JdbcClient db) throws IOException {
        this.mapper = mapper;
        this.db = db;
        this.checks = checks.stream().collect(Collectors.toMap(Check::name, Function.identity()));
        try (InputStream in = new ClassPathResource("rules.yaml").getInputStream()) {
            this.rules = Arrays.asList(mapper.convertValue(new Yaml().load(in), Rule[].class));
        }
        for (Rule rule : rules) {
            if (rule.enabled() && !this.checks.containsKey(rule.check())) {
                throw new IllegalStateException("No check named " + rule.check() + " for rule " + rule.id());
            }
        }
    }

    /** The starting rules, as written in rules.yaml. */
    public List<Rule> rules() {
        return rules;
    }

    /** The rules in use now. Read on each call, so an approved limit applies from the next run without a restart. */
    public List<Rule> active() {
        Map<String, Rule> saved = db.sql("SELECT DISTINCT ON (rule_id) body::text FROM rule_version ORDER BY rule_id, version DESC")
                .query(String.class).list().stream().map(this::parse).collect(Collectors.toMap(Rule::id, Function.identity()));
        return rules.stream().map(rule -> {
            Rule newest = saved.get(rule.id());
            return newest != null && newest.version() > rule.version() ? newest : rule;
        }).toList();
    }

    private Rule parse(String body) {
        try {
            return mapper.readValue(body, Rule.class);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }

    public List<Finding> run(List<Delivery> arrived, String campaign, ZoneId zone) {
        return active().stream().filter(Rule::enabled)
                .flatMap(rule -> checks.get(rule.check()).run(arrived, rule, campaign, zone).stream()).toList();
    }
}
