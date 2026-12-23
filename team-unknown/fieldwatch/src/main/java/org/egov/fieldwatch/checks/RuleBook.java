package org.egov.fieldwatch.checks;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.io.InputStream;
import java.util.Arrays;
import java.util.List;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.Resource;
import org.springframework.stereotype.Component;
import org.yaml.snakeyaml.Yaml;

/** Loads the rules file (fieldwatch.rules-file, rules.yaml inside the jar by default). Refuses to start if an enabled rule cannot run. */
@Component
public class RuleBook {
    private final List<Rule> rules;
    private final RuleRunner runner;

    RuleBook(RuleRunner runner, RuleValidator validator, ObjectMapper mapper, @Value("${fieldwatch.rules-file}") Resource file) throws IOException {
        this.runner = runner;
        try (InputStream in = file.getInputStream()) {
            this.rules = Arrays.asList(mapper.convertValue(new Yaml().load(in), Rule[].class));
        }
        for (Rule rule : enabled()) {
            List<String> problems = validator.problems(rule);
            if (!problems.isEmpty()) throw new IllegalStateException("Rule " + rule.id() + " cannot run: " + String.join(". ", problems));
        }
    }

    public List<Rule> rules() {
        return rules;
    }

    public final List<Rule> enabled() {
        return rules.stream().filter(Rule::enabled).toList();
    }

    public List<Finding> run(Rule rule, RunContext context) {
        return runner.run(rule, context);
    }
}
