package org.egov.fieldwatch.checks;

import java.util.ArrayList;
import java.math.BigDecimal;
import java.util.Collection;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.egov.fieldwatch.checks.Measure.Step;
import org.egov.fieldwatch.checks.Signal.Hit;

/**
 * Runs every rule. The rule's signal measures, the rule's conditions decide, and each worker or area over the limit gets one finding.
 * It has no database and no clock, so it is tested with plain numbers.
 */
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
        List<Reading> readings = signal.read(new SignalInput(context, rule, signal.info()));
        Set<String> spotChecks = new HashSet<>();
        Set<String> ownLimits = new HashSet<>();
        List<Hit> hits = worst(rule, readings, spotChecks, ownLimits);
        Peers<Reading> peers = new Peers<>(signal.readsEveryWorker() && !hits.isEmpty() ? readings : List.of(), Reading::areaPath);
        return hits.stream().map(hit -> {
            Map<String, Object> compared = new LinkedHashMap<>(signal.compare(hit, hits));
            compared.putAll(usual(hit, peers));
            // So the supervisor knows why the limit differs from the rule's, or why a case under this area's limit was flagged.
            if (ownLimits.contains(hit.reading().key())) compared.put("area_limit", true);
            if (spotChecks.contains(hit.reading().key())) compared.put("spot_check", true);
            return finding(rule, context.campaign(), hit, compared);
        }).toList();
    }

    /**
     * The rule's conditions as they hold where the reading was made: an area limit replaces the rule's own limit of its condition. Of two
     * area limits for the same condition, the one for the smaller area counts. Only the conditions that apply to the reading.
     */
    static List<Condition> conditions(Rule rule, Reading reading) {
        List<Condition> when = new ArrayList<>();
        for (int i = 0; i < rule.when().size(); i++) {
            Condition c = rule.when().get(i);
            if (!c.appliesTo(reading)) continue;
            AreaLimit own = areaLimit(rule, i, reading.areaPath());
            when.add(own == null ? c : new Condition(c.metric(), c.op(), own.limit(), c.subject()));
        }
        return when;
    }

    private static AreaLimit areaLimit(Rule rule, int condition, String areaPath) {
        AreaLimit found = null;
        for (AreaLimit a : rule.areaLimits()) {
            if (a.condition() == condition && a.covers(areaPath) && (found == null || a.area().length() > found.area().length())) found = a;
        }
        return found;
    }

    /** One in spotCheckEvery of the cases that only an area limit kept from being flagged. The same case is always chosen, or always not. */
    private static boolean spotChecked(Rule rule, Reading reading) {
        int every = 0;
        for (int i = 0; i < rule.when().size(); i++) {
            AreaLimit own = areaLimit(rule, i, reading.areaPath());
            if (own != null && own.spotCheckEvery() > 0) every = every == 0 ? own.spotCheckEvery() : Math.min(every, own.spotCheckEvery());
        }
        return every > 0 && Math.floorMod((rule.id() + "|" + reading.key()).hashCode(), every) == 0;
    }

    /** What the other workers nearby had on the same day, so a supervisor sees whether this is unusual here. Empty when they are too few. */
    private static Map<String, Object> usual(Hit hit, Peers<Reading> peers) {
        Reading own = hit.reading();
        String metric = hit.first().metric();
        if (own.workerRef() == null) return Map.of();
        List<Reading> others = peers.around(own.areaPath(), r -> r.workerRef() != null && !r.workerRef().equals(own.workerRef())
                && r.day().equals(own.day()) && r.metrics().containsKey(metric));
        if (others.isEmpty()) return Map.of();
        return Map.of("others_usual", Peers.usual(others.stream().map(r -> r.metrics().get(metric).shown()).toList()), "others_compared", others.size());
    }

    /** One hit per worker or area and day: the reading with the worst value. Of equal ones, the first. */
    private static List<Hit> worst(Rule rule, List<Reading> readings, Set<String> spotChecks, Set<String> ownLimits) {
        Map<String, Hit> hits = new LinkedHashMap<>();
        Map<String, Hit> spot = new LinkedHashMap<>();
        for (Reading reading : readings) {
            List<Condition> own = rule.when().stream().filter(c -> c.appliesTo(reading)).toList();
            if (own.isEmpty() || skipped(rule, reading)) continue;
            List<Condition> here = rule.areaLimits().isEmpty() ? own : conditions(rule, reading);
            if (here.stream().allMatch(c -> c.holds(reading))) {
                hits.merge(reading.key(), new Hit(reading, here.get(0), 1), RuleRunner::worse);
                if (!here.equals(own)) ownLimits.add(reading.key());
            } else if (own.stream().allMatch(c -> c.holds(reading)) && spotChecked(rule, reading)) {
                spot.merge(reading.key(), new Hit(reading, own.get(0), 1), RuleRunner::worse);
            }
        }
        spot.forEach((key, hit) -> {
            if (hits.putIfAbsent(key, hit) == null) spotChecks.add(key);
        });
        return new ArrayList<>(hits.values());
    }

    private static Hit worse(Hit known, Hit next) {
        int order = next.measure().shown().compareTo(known.measure().shown());
        boolean worse = known.first().op().upwards() ? order > 0 : order < 0;
        return new Hit(worse ? next.reading() : known.reading(), known.first(), known.readings() + 1);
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
        // Every number the conditions compared, so a later analysis can learn any of the rule's limits and not only the first.
        Map<String, BigDecimal> values = new TreeMap<>();
        rule.when().stream().filter(c -> c.appliesTo(reading)).forEach(c -> {
            Measure m = reading.metrics().get(c.metric());
            if (m != null) values.put(c.metric(), m.value());
        });
        return new Finding(rule, campaign, reading.workerRef(), step.areaPath(), reading.day(), measure.shown(), hit.first().limit(),
                step.at(), evidence, values);
    }
}
