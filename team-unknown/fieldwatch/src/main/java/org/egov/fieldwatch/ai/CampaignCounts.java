package org.egov.fieldwatch.ai;

import java.time.LocalDate;
import java.time.ZoneId;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.egov.fieldwatch.checks.Delivery;
import org.egov.fieldwatch.checks.Rule;
import org.egov.fieldwatch.checks.RuleBook;
import org.egov.fieldwatch.checks.RunContext;
import org.egov.fieldwatch.checks.WorkerPatterns;
import org.egov.fieldwatch.checks.WorkerPatterns.WorkerDay;
import org.egov.fieldwatch.checks.WorkerPatterns.WorkerPattern;

/** What a campaign adds up to, one day at a time. The records of a day are dropped once they are counted. */
class CampaignCounts {
    /** Signals that need nothing but the deliveries, so they can also look at a day the engine never ran on. */
    static final Set<String> FROM_DELIVERIES = Set.of("worker_deliveries", "worker_day");
    private final WorkerPatterns patterns;
    private final RuleBook book;
    private final List<Rule> rules;
    private final ZoneId zone;
    private final Map<WorkerPattern, Map<WorkerDay, Integer>> measured = new LinkedHashMap<>();
    /** Worker days that a rule of today finds, by rule id. */
    private final Map<String, Set<WorkerDay>> found = new HashMap<>();
    private int workerDays;

    /** @param rules the rules that run now */
    CampaignCounts(WorkerPatterns patterns, RuleBook book, List<Rule> rules, ZoneId zone) {
        this.patterns = patterns;
        this.book = book;
        this.rules = rules;
        this.zone = zone;
        patterns.all().forEach(p -> measured.put(p, new HashMap<>()));
    }

    void add(List<Delivery> deliveries, String campaign, LocalDate date) {
        Set<WorkerDay> days = WorkerPatterns.days(deliveries, zone, patterns.minDeliveries()).keySet();
        workerDays += days.size();
        RunContext context = WorkerPatterns.wholeDay(deliveries, campaign, date, zone);
        measured.forEach((pattern, values) -> values.putAll(patterns.measure(pattern, context, days)));
        for (Rule rule : rules) {
            if (!FROM_DELIVERIES.contains(rule.signal())) continue;
            Set<WorkerDay> mine = found.computeIfAbsent(rule.id(), id -> new HashSet<>());
            book.run(rule, context).forEach(f -> mine.add(new WorkerDay(f.workerRef(), f.day())));
        }
    }

    int workerDays() {
        return workerDays;
    }

    Map<WorkerPattern, Map<WorkerDay, Integer>> measured() {
        return measured;
    }

    Set<WorkerDay> foundBy(Rule rule) {
        return found.getOrDefault(rule.id(), Set.of());
    }
}
