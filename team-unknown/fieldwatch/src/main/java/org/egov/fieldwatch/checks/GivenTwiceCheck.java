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
import org.egov.fieldwatch.engine.CampaignDay;
import org.egov.fieldwatch.engine.GivenTwiceSource;
import org.egov.fieldwatch.engine.GivenTwiceSource.SecondDose;
import org.springframework.stereotype.Component;

/**
 * A worker gave the medicine to several children who already had it in this round. The field app stops this on one phone, but a second
 * phone may not know about the first visit. One flag per worker and day, for the worker who came second, raised as the records arrive.
 */
@Component
public class GivenTwiceCheck implements Check {
    private final GivenTwiceSource source;
    private final CampaignDay clock;
    private final FieldWatchProperties properties;

    GivenTwiceCheck(GivenTwiceSource source, CampaignDay clock, FieldWatchProperties properties) {
        this.source = source;
        this.clock = clock;
        this.properties = properties;
    }

    @Override
    public String name() {
        return "given_twice";
    }

    @Override
    public List<Finding> run(List<Delivery> deliveries, Rule rule, String campaign, ZoneId zone) {
        return evaluate(source.doses(rule.intParam("round_days")), deliveries, clock.now(), properties.day(), rule, campaign);
    }

    /** The whole check, with everything passed in, so it can be tested without a database or a clock. */
    static List<Finding> evaluate(List<SecondDose> doses, List<Delivery> arrived, Instant now, LocalDate day, Rule rule, String campaign) {
        int limit = rule.intParam("max_children");
        Map<String, List<SecondDose>> byWorker = doses.stream().filter(d -> !d.arrivedAt().isAfter(now))
                .collect(Collectors.groupingBy(SecondDose::workerRef));
        Map<String, Long> deliveries = arrived.stream().collect(Collectors.groupingBy(Delivery::workerRef, Collectors.counting()));
        List<Finding> findings = new ArrayList<>();
        byWorker.forEach((worker, second) -> {
            if (second.size() <= limit) return;
            List<SecondDose> inOrder = second.stream().sorted(Comparator.comparing(SecondDose::givenAt)).toList();
            SecondDose crossed = inOrder.get(limit);
            findings.add(new Finding(rule, campaign, worker, crossed.areaPath(), day, BigDecimal.valueOf(second.size()),
                    BigDecimal.valueOf(limit), crossed.givenAt(), evidence(worker, inOrder, deliveries.getOrDefault(worker, 0L))));
        });
        return findings;
    }

    private static Map<String, Object> evidence(String worker, List<SecondDose> doses, long deliveries) {
        Map<String, Long> byFirst = doses.stream().filter(d -> !d.firstWorkerRef().equals(worker))
                .collect(Collectors.groupingBy(SecondDose::firstWorkerRef, Collectors.counting()));
        List<Long> minutes = doses.stream().map(d -> Duration.between(d.firstAt(), d.givenAt()).toMinutes()).sorted().toList();
        Map<String, Object> evidence = new HashMap<>();
        evidence.put("first_dose_by_same_worker", doses.size() - byFirst.values().stream().mapToLong(Long::longValue).sum());
        evidence.put("other_workers_who_came_first", byFirst.size());
        evidence.put("most_shared_with_one_worker", byFirst.values().stream().mapToLong(Long::longValue).max().orElse(0));
        evidence.put("first_dose_already_on_server", doses.stream().filter(SecondDose::wasOnServer).count());
        evidence.put("usual_minutes_between_doses", minutes.get((minutes.size() - 1) / 2));
        evidence.put("deliveries_today", deliveries);
        evidence.put("first_at", doses.get(0).givenAt().toString());
        return evidence;
    }
}
