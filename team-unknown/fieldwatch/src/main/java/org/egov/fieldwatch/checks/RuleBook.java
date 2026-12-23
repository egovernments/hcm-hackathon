package org.egov.fieldwatch.checks;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.annotation.PostConstruct;
import java.io.IOException;
import java.io.InputStream;
import java.util.Arrays;
import java.util.List;
import org.egov.fieldwatch.store.RuleStore;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.Resource;
import org.springframework.stereotype.Component;
import org.yaml.snakeyaml.Yaml;

/**
 * The rules file (fieldwatch.rules-file, rules.yaml inside the jar by default) is the starting set. After that the stored versions decide,
 * so a rule can change while the engine runs. Refuses to start if an enabled rule of the file cannot run.
 */
@Component
public class RuleBook {
    private final List<Rule> rules;
    private final RuleRunner runner;
    private final RuleStore store;

    RuleBook(RuleRunner runner, RuleValidator validator, RuleStore store, ObjectMapper mapper, @Value("${fieldwatch.rules-file}") Resource file)
            throws IOException {
        this.runner = runner;
        this.store = store;
        try (InputStream in = file.getInputStream()) {
            this.rules = Arrays.asList(mapper.convertValue(new Yaml().load(in), Rule[].class));
        }
        for (Rule rule : rules.stream().filter(Rule::enabled).toList()) {
            List<String> problems = validator.problems(rule);
            if (!problems.isEmpty()) throw new IllegalStateException("Rule " + rule.id() + " cannot run: " + String.join(". ", problems));
        }
    }

    @PostConstruct
    void seed() {
        store.seed(rules);
    }

    /** The rules of the file. */
    public List<Rule> rules() {
        return rules;
    }

    /** The rules that run now. */
    public List<Rule> enabled() {
        return store.active();
    }

    public List<Finding> run(Rule rule, RunContext context) {
        return runner.run(rule, context);
    }
}
