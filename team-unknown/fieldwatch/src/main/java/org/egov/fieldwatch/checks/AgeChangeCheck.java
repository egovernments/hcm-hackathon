package org.egov.fieldwatch.checks;

import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.engine.AgeChangeSource;
import org.egov.fieldwatch.engine.AgeChangeSource.AgeChange;
import org.egov.fieldwatch.engine.CampaignDay;
import org.springframework.stereotype.Component;

/**
 * A worker changed the ages of several children just before giving them the medicine. The app offers only the medicine for the age it has, so
 * a changed age makes it offer another one, for example because the right one ran out. One flag per worker and day, raised as the records arrive.
 */
@Component
public class AgeChangeCheck implements Check {
    private final AgeChangeSource source;
    private final CampaignDay clock;
    private final FieldWatchProperties properties;

    AgeChangeCheck(AgeChangeSource source, CampaignDay clock, FieldWatchProperties properties) {
        this.source = source;
        this.clock = clock;
        this.properties = properties;
    }

    @Override
    public String name() {
        return "age_change";
    }

    @Override
    public List<Finding> run(List<Delivery> deliveries, Rule rule, String campaign, ZoneId zone) {
        List<AgeChange> changes = source.changes(rule.intParam("minutes_before"), rule.intParam("tolerance_months"));
        return evaluate(changes, deliveries, clock.now(), properties.day(), rule, campaign);
    }

    /** The whole check, with everything passed in, so it can be tested without a database or a clock. */
    static List<Finding> evaluate(List<AgeChange> changes, List<Delivery> arrived, Instant now, LocalDate day, Rule rule, String campaign) {
        int limit = rule.intParam("max_changes");
        Map<String, List<AgeChange>> byWorker = changes.stream().filter(c -> !c.arrivedAt().isAfter(now))
                .collect(Collectors.groupingBy(AgeChange::workerRef));
        Map<String, Long> deliveries = arrived.stream().collect(Collectors.groupingBy(Delivery::workerRef, Collectors.counting()));
        List<Finding> findings = new ArrayList<>();
        byWorker.forEach((worker, changed) -> {
            if (changed.size() <= limit) return;
            List<AgeChange> inOrder = changed.stream().sorted(Comparator.comparing(AgeChange::givenAt)).toList();
            AgeChange crossed = inOrder.get(limit);
            int younger = (int) changed.stream().filter(AgeChange::younger).count();
            List<Long> seconds = changed.stream().map(c -> Duration.between(c.changedAt(), c.givenAt()).toSeconds()).sorted().toList();
            Map<String, Object> evidence = new HashMap<>();
            evidence.put("changed_to_younger", younger);
            evidence.put("changed_to_older", changed.size() - younger);
            evidence.put("usual_seconds_from_change_to_dose", seconds.get((seconds.size() - 1) / 2));
            evidence.put("deliveries_today", deliveries.getOrDefault(worker, 0L));
            evidence.put("first_at", inOrder.get(0).changedAt().toString());
            findings.add(new Finding(rule, campaign, worker, crossed.areaPath(), day, BigDecimal.valueOf(changed.size()),
                    BigDecimal.valueOf(limit), crossed.givenAt(), evidence));
        });
        return findings;
    }
}
