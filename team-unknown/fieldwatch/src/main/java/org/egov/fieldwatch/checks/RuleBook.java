package org.egov.fieldwatch.checks;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.io.InputStream;
import java.time.ZoneId;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.Resource;
import org.springframework.stereotype.Component;
import org.yaml.snakeyaml.Yaml;

/** Loads the rules file (fieldwatch.rules-file, rules.yaml inside the jar by default) and runs the enabled rules. Refuses to start if an enabled rule has no check. */
@Component
public class RuleBook {
    private final List<Rule> rules;
    private final Map<String, Check> checks;

    RuleBook(List<Check> checks, ObjectMapper mapper, @Value("${fieldwatch.rules-file}") Resource file) throws IOException {
        this.checks = checks.stream().collect(Collectors.toMap(Check::name, Function.identity()));
        try (InputStream in = file.getInputStream()) {
            this.rules = Arrays.asList(mapper.convertValue(new Yaml().load(in), Rule[].class));
        }
        for (Rule rule : rules) {
            if (rule.enabled() && !this.checks.containsKey(rule.check())) {
                throw new IllegalStateException("No check named " + rule.check() + " for rule " + rule.id());
            }
        }
    }

    public List<Rule> rules() {
        return rules;
    }

    public List<Rule> enabled() {
        return rules.stream().filter(Rule::enabled).toList();
    }

    public List<Finding> run(Rule rule, List<Delivery> arrived, String campaign, ZoneId zone) {
        return checks.get(rule.check()).run(arrived, rule, campaign, zone);
    }
}
