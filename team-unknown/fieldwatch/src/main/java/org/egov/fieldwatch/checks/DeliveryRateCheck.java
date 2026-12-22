package org.egov.fieldwatch.checks;

import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import org.springframework.stereotype.Component;

/** Too many deliveries by one worker in a short time. Use this class as the pattern for the other checks. */
@Component
public class DeliveryRateCheck implements Check {
    private record WorkerDay(String worker, LocalDate day) {}

    @Override
    public String name() {
        return "delivery_rate";
    }

    @Override
    public List<Finding> run(List<Delivery> deliveries, Rule rule, String campaign, ZoneId zone) {
        Duration window = Duration.ofMinutes(rule.intParam("window_minutes"));
        int limit = rule.intParam("max_events");
        List<Finding> findings = new ArrayList<>();

        deliveries.stream()
                .collect(Collectors.groupingBy(d -> new WorkerDay(d.workerRef(), LocalDate.ofInstant(d.occurredAt(), zone))))
                .forEach((key, items) -> {
                    items.sort(Comparator.comparing(Delivery::occurredAt));
                    int best = 0, bestStart = 0, bestEnd = 0, start = 0;
                    Instant crossedAt = null;
                    for (int end = 0; end < items.size(); end++) {
                        Instant at = items.get(end).occurredAt();
                        while (Duration.between(items.get(start).occurredAt(), at).compareTo(window) >= 0) start++;
                        int count = end - start + 1;
                        if (count > limit && crossedAt == null) crossedAt = at;
                        if (count > best) {
                            best = count;
                            bestStart = start;
                            bestEnd = end;
                        }
                    }
                    if (crossedAt != null) {
                        findings.add(new Finding(rule, campaign, key.worker(), items.get(bestEnd).areaPath(), key.day(),
                                BigDecimal.valueOf(best), BigDecimal.valueOf(limit), crossedAt,
                                Map.of("deliveries", best,
                                        "window_start", items.get(bestStart).occurredAt().toString(),
                                        "window_end", items.get(bestEnd).occurredAt().toString())));
                    }
                });
        return findings;
    }
}
