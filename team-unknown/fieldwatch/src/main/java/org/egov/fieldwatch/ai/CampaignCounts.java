package org.egov.fieldwatch.ai;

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
import org.egov.fieldwatch.checks.WorkerPatternCheck;
import org.egov.fieldwatch.checks.WorkerPatternCheck.WorkerDay;
import org.egov.fieldwatch.checks.WorkerPatterns.WorkerPattern;

/** What a campaign adds up to, one day at a time. The records of a day are dropped once they are counted. */
class CampaignCounts {
    /** Checks that need nothing but the deliveries, so they can also look at a day the engine never ran on. */
    private static final Set<String> FROM_DELIVERIES = Set.of("delivery_rate", "outside_hours", WorkerPatternCheck.NAME);

    private final RuleBook book;
    private final ZoneId zone;
    private final int minDeliveries;
    private final Map<WorkerPattern, Map<WorkerDay, Integer>> measured = new LinkedHashMap<>();
    /** Worker days that a rule of today finds, by rule id. */
    private final Map<String, Set<WorkerDay>> found = new HashMap<>();
    private int workerDays;

    CampaignCounts(List<WorkerPattern> patterns, RuleBook book, ZoneId zone, int minDeliveries) {
        this.book = book;
        this.zone = zone;
        this.minDeliveries = minDeliveries;
        patterns.forEach(p -> measured.put(p, new HashMap<>()));
    }

    void add(List<Delivery> deliveries, String campaign) {
        Map<WorkerDay, List<Delivery>> days = WorkerPatternCheck.days(deliveries, zone, minDeliveries);
        workerDays += days.size();
        measured.forEach((pattern, values) -> days.forEach((key, day) -> values.put(key, pattern.measure(day, zone))));
        for (Rule rule : book.enabled()) {
            if (!FROM_DELIVERIES.contains(rule.check())) continue;
            Set<WorkerDay> mine = found.computeIfAbsent(rule.id(), id -> new HashSet<>());
            book.run(rule, deliveries, campaign, zone).forEach(f -> mine.add(new WorkerDay(f.workerRef(), f.day())));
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
