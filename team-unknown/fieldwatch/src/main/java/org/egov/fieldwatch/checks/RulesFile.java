package org.egov.fieldwatch.checks;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.io.InputStream;
import java.util.List;
import org.springframework.core.io.Resource;
import org.yaml.snakeyaml.Yaml;

/** Everything a person may set about the checks, in one file: the rules, and the patterns the analysis may turn into a new rule. */
public record RulesFile(List<Rule> rules, List<WorkerPatterns.Entry> patterns) {
    public RulesFile {
        rules = rules == null ? List.of() : List.copyOf(rules);
        patterns = patterns == null ? List.of() : List.copyOf(patterns);
    }

    public static RulesFile read(Resource file, ObjectMapper mapper) throws IOException {
        try (InputStream in = file.getInputStream()) {
            return mapper.convertValue(new Yaml().load(in), RulesFile.class);
        }
    }
}
