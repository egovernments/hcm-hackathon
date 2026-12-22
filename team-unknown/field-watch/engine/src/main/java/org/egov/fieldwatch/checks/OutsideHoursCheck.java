package org.egov.fieldwatch.checks;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.function.IntPredicate;
import java.util.stream.Collectors;
import org.springframework.stereotype.Component;

/** Too many deliveries by one worker outside working hours. Early and late records of one local day count together. */
@Component
public class OutsideHoursCheck implements Check {
    private record WorkerDay(String worker, LocalDate day) {}

    @Override
    public String name() {
        return "outside_hours";
    }

    @Override
    public List<Finding> run(List<Delivery> deliveries, Rule rule, String campaign, ZoneId zone) {
        int start = rule.intParam("start_hour"), end = rule.intParam("end_hour"), limit = rule.intParam("max_events");
        IntPredicate outside = hour -> hour < start || hour >= end;
        String workingHours = "%02d:00 to %02d:00".formatted(start, end);
        List<Finding> findings = new ArrayList<>();

        deliveries.stream()
                .filter(d -> outside.test(d.occurredAt().atZone(zone).getHour()))
                .collect(Collectors.groupingBy(d -> new WorkerDay(d.workerRef(), LocalDate.ofInstant(d.occurredAt(), zone))))
                .forEach((key, items) -> {
                    if (items.size() <= limit) return;
                    items.sort(Comparator.comparing(Delivery::occurredAt));
                    Delivery crossing = items.get(limit); // the first one over the limit
                    findings.add(new Finding(rule, campaign, key.worker(), crossing.areaPath(), key.day(),
                            BigDecimal.valueOf(items.size()), BigDecimal.valueOf(limit), crossing.occurredAt(),
                            Map.of("outside_hours", items.size(),
                                    "earliest", items.get(0).occurredAt().toString(),
                                    "latest", items.get(items.size() - 1).occurredAt().toString(),
                                    "working_hours", workingHours)));
                });
        return findings;
    }
}
