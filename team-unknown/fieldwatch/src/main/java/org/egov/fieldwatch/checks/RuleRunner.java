package org.egov.fieldwatch.checks;

import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.egov.fieldwatch.checks.Measure.Step;
import org.egov.fieldwatch.checks.Signal.Hit;
import org.springframework.stereotype.Component;

/**
 * Runs every rule. The rule's signal measures, the rule's conditions decide, and each worker or area over the limit gets one finding.
 * It has no database and no clock, so it is tested with plain numbers.
 */
@Component
public class RuleRunner {
    private final Map<String, Signal> signals;

    public RuleRunner(List<Signal> signals) {
        this.signals = signals.stream().collect(Collectors.toMap(s -> s.info().code(), Function.identity(), (a, b) -> {
            throw new IllegalStateException("Two signals are named " + a.info().code());
        }, TreeMap::new));
    }

    /** By code, in alphabetical order. */
    public Collection<Signal> signals() {
        return signals.values();
    }

    public List<Finding> run(Rule rule, RunContext context) {
        Signal signal = signals.get(rule.signal());
        List<Hit> hits = worst(rule, signal.read(new SignalInput(context, rule, signal.info())));
        return hits.stream().map(hit -> finding(rule, context.campaign(), hit, signal.compare(hit, hits))).toList();
    }

    /** One hit per worker or area and day: the reading with the worst value. Of equal ones, the first. */
    private static List<Hit> worst(Rule rule, List<Reading> readings) {
        Map<String, Hit> hits = new LinkedHashMap<>();
        for (Reading reading : readings) {
            List<Condition> when = rule.when().stream().filter(c -> c.appliesTo(reading)).toList();
            if (when.isEmpty() || !when.stream().allMatch(c -> c.holds(reading)) || skipped(rule, reading)) continue;
            hits.merge(reading.key(), new Hit(reading, when.get(0), 1), (known, next) -> {
                int order = next.measure().shown().compareTo(known.measure().shown());
                boolean worse = known.first().op().upwards() ? order > 0 : order < 0;
                return new Hit(worse ? next.reading() : known.reading(), known.first(), known.readings() + 1);
            });
        }
        return new ArrayList<>(hits.values());
    }

    private static boolean skipped(Rule rule, Reading reading) {
        return rule.skipWhen().stream().anyMatch(group -> group.stream().allMatch(c -> c.appliesTo(reading) && c.holds(reading)));
    }

    /** A count is dated by the item that broke the limit, everything else by the time of its reading. */
    private static Finding finding(Rule rule, String campaign, Hit hit, Map<String, Object> compared) {
        Reading reading = hit.reading();
        Measure measure = hit.measure();
        Map<String, Object> evidence = new LinkedHashMap<>(reading.evidence());
        rule.when().stream().map(c -> reading.metrics().get(c.metric())).filter(m -> m != null).forEach(m -> evidence.putAll(m.evidence()));
        evidence.putAll(compared);
        Step step = new Step(reading.at(), reading.areaPath());
        if (!measure.steps().isEmpty()) {
            int over = hit.first().op().upwards() ? hit.first().firstOver() : measure.steps().size();
            step = measure.steps().get(Math.min(Math.max(over, 1), measure.steps().size()) - 1);
        }
        return new Finding(rule, campaign, reading.workerRef(), step.areaPath(), reading.day(), measure.shown(), hit.first().limit(),
                step.at(), evidence);
    }
}
