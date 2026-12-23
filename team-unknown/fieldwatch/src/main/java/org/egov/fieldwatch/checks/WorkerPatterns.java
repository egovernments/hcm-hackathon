package org.egov.fieldwatch.checks;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.io.InputStream;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.Resource;
import org.springframework.stereotype.Component;
import org.yaml.snakeyaml.Yaml;

/** The patterns that may become a rule, from patterns.yaml. Refuses to start when one of them could not run. */
@Component
public class WorkerPatterns {
    record Entry(String id, String title, String meaning, Map<String, Object> params, String explanation, String innocentReason) {}

    /** draft is the rule it would become, still without a limit. */
    public record WorkerPattern(String meaning, Rule draft) {
        public int measure(List<Delivery> inOrder, ZoneId zone) {
            return WorkerMeasure.in(draft).of(inOrder, draft, zone);
        }

        public Rule rule(String severity, int limit, int minDeliveries) {
            Map<String, Object> params = new LinkedHashMap<>(draft.params());
            params.put("limit", limit);
            params.put("min_deliveries", minDeliveries);
            return new Rule(draft.id(), 1, WorkerPatternCheck.NAME, draft.title(), severity, params, draft.explanation(), draft.innocentReason(), true);
        }
    }

    private final List<WorkerPattern> patterns = new ArrayList<>();

    WorkerPatterns(ObjectMapper mapper, @Value("${fieldwatch.learning.patterns-file}") Resource file) throws IOException {
        Entry[] entries;
        try (InputStream in = file.getInputStream()) {
            entries = mapper.convertValue(new Yaml().load(in), Entry[].class);
        }
        Set<String> ids = new HashSet<>();
        for (Entry e : entries == null ? new Entry[0] : entries) {
            if (e.id() == null || !e.id().startsWith("L-") || !ids.add(e.id())) {
                throw new IllegalStateException("A pattern needs its own id that starts with L-: " + e.id());
            }
            if (e.title() == null || e.meaning() == null || e.explanation() == null || e.innocentReason() == null) {
                throw new IllegalStateException("Pattern " + e.id() + " needs title, meaning, explanation and innocent_reason");
            }
            Rule draft = new Rule(e.id(), 1, WorkerPatternCheck.NAME, e.title(), "medium", e.params(), e.explanation(), e.innocentReason(), false);
            WorkerMeasure.in(draft);
            patterns.add(new WorkerPattern(e.meaning(), draft));
        }
    }

    public List<WorkerPattern> all() {
        return List.copyOf(patterns);
    }
}
