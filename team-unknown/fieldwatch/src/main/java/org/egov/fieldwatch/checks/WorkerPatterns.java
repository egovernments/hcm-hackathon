package org.egov.fieldwatch.checks;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.io.InputStream;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import org.egov.fieldwatch.checks.Condition.Op;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.Resource;
import org.springframework.stereotype.Component;
import org.yaml.snakeyaml.Yaml;

/** The patterns that may become a rule, from patterns.yaml. Refuses to start when one of them could not run. */
@Component
public class WorkerPatterns {
    /** The setting of a signal that leaves short days out. */
    public static final String MIN_DELIVERIES = "min_deliveries";

    record Entry(String id, String signal, String metric, Map<String, Object> params, String title, String meaning, String explanation,
                 String innocentReason) {}

    public record WorkerDay(String worker, LocalDate day) {}

    /** draft is the rule it would become, still without a limit. */
    public record WorkerPattern(String metric, String meaning, Rule draft) {
        public Rule rule(String severity, int limit) {
            return draft.toBuilder().severity(severity).when(List.of(new Condition(metric, Op.GT, BigDecimal.valueOf(limit), null))).enabled(true).build();
        }
    }

    private final List<WorkerPattern> patterns = new ArrayList<>();
    private final Map<String, Signal> signals;
    private final int minDeliveries;

    WorkerPatterns(ObjectMapper mapper, RuleRunner runner, RuleValidator validator, @Value("${fieldwatch.learning.patterns-file}") Resource file,
                   @Value("${fieldwatch.learning.min-deliveries}") int minDeliveries) throws IOException {
        this.signals = runner.signals().stream().collect(Collectors.toMap(s -> s.info().code(), s -> s));
        this.minDeliveries = minDeliveries;
        Entry[] entries;
        try (InputStream in = file.getInputStream()) {
            entries = mapper.convertValue(new Yaml().load(in), Entry[].class);
        }
        Set<String> ids = new HashSet<>();
        for (Entry e : entries == null ? new Entry[0] : entries) {
            Map<String, Object> params = new LinkedHashMap<>(e.params() == null ? Map.of() : e.params());
            Signal signal = signals.get(e.signal());
            // So that the rule leaves out the same short days as the analysis.
            if (signal != null && signal.info().params().stream().anyMatch(p -> p.name().equals(MIN_DELIVERIES))) params.put(MIN_DELIVERIES, minDeliveries);
            WorkerPattern pattern = new WorkerPattern(e.metric(), e.meaning(), Rule.builder().id(e.id()).version(1).signal(e.signal()).params(params)
                    .title(e.title()).explanation(e.explanation()).innocentReason(e.innocentReason()).build());
            List<String> problems = validator.problems(pattern.rule("medium", 1));
            if (e.meaning() == null) problems.add("meaning is missing");
            if (!ids.add(e.id())) problems.add("another pattern has this id");
            if (!problems.isEmpty()) throw new IllegalStateException("Pattern " + e.id() + " cannot run: " + String.join(". ", problems));
            patterns.add(pattern);
        }
    }

    public List<WorkerPattern> all() {
        return List.copyOf(patterns);
    }

    /** Each worker's day, with its deliveries in order of time. Short days say too little, so they are left out. */
    public static Map<WorkerDay, List<Delivery>> days(List<Delivery> deliveries, ZoneId zone, int minDeliveries) {
        Map<WorkerDay, List<Delivery>> days = deliveries.stream()
                .sorted(Comparator.comparing(Delivery::occurredAt).thenComparing(Delivery::areaPath))
                .collect(Collectors.groupingBy(d -> new WorkerDay(d.workerRef(), LocalDate.ofInstant(d.occurredAt(), zone))));
        days.values().removeIf(d -> d.size() < minDeliveries);
        return days;
    }

    /** What a rule sees on any day of the campaign, once that day is over. */
    public static RunContext wholeDay(List<Delivery> deliveries, String campaign, LocalDate date, ZoneId zone) {
        Instant end = date.plusDays(1).atStartOfDay(zone).toInstant();
        return new RunContext(deliveries, campaign, end, date, zone);
    }

    /** The pattern's number for each of these worker days. */
    public Map<WorkerDay, Integer> measure(WorkerPattern pattern, RunContext context, Set<WorkerDay> days) {
        Signal signal = signals.get(pattern.draft().signal());
        Map<WorkerDay, Integer> values = new HashMap<>();
        for (Reading r : signal.read(new SignalInput(context, pattern.draft(), signal.info()))) {
            WorkerDay key = new WorkerDay(r.workerRef(), r.day());
            Measure measure = r.metrics().get(pattern.metric());
            if (measure != null && days.contains(key)) values.put(key, measure.value().intValue());
        }
        return values;
    }

    public int minDeliveries() {
        return minDeliveries;
    }
}
