package org.egov.fieldwatch.checks;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import org.springframework.stereotype.Component;

/** Runs every rule made of the building blocks in {@link WorkerMeasure}: learned from an earlier campaign, or written in rules.yaml. */
@Component
public class WorkerPatternCheck implements Check {
    public static final String NAME = "worker_pattern";

    public record WorkerDay(String worker, LocalDate day) {}

    @Override
    public String name() {
        return NAME;
    }

    /** Each worker's day, with its deliveries in order of time. Short days say too little, so they are left out. */
    public static Map<WorkerDay, List<Delivery>> days(List<Delivery> deliveries, ZoneId zone, int minDeliveries) {
        Map<WorkerDay, List<Delivery>> days = deliveries.stream()
                .sorted(Comparator.comparing(Delivery::occurredAt).thenComparing(Delivery::areaPath))
                .collect(Collectors.groupingBy(d -> new WorkerDay(d.workerRef(), LocalDate.ofInstant(d.occurredAt(), zone))));
        days.values().removeIf(d -> d.size() < minDeliveries);
        return days;
    }

    @Override
    public List<Finding> run(List<Delivery> deliveries, Rule rule, String campaign, ZoneId zone) {
        WorkerMeasure measure = WorkerMeasure.in(rule);
        int limit = rule.intParam("limit");
        List<Finding> findings = new ArrayList<>();
        days(deliveries, zone, rule.intParam("min_deliveries")).forEach((key, day) -> {
            int measured = measure.of(day, rule, zone);
            if (measured <= limit) return;
            Delivery last = day.get(day.size() - 1);
            findings.add(new Finding(rule, campaign, key.worker(), last.areaPath(), key.day(), BigDecimal.valueOf(measured),
                    BigDecimal.valueOf(limit), last.occurredAt(), Map.of("deliveries", day.size(),
                    "first_record", day.get(0).occurredAt().toString(), "last_record", last.occurredAt().toString())));
        });
        return findings;
    }
}
