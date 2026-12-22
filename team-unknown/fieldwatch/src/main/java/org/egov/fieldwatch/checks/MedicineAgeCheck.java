package org.egov.fieldwatch.checks;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.IntFunction;
import java.util.stream.Collectors;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.engine.CampaignDay;
import org.egov.fieldwatch.engine.MedicineSource;
import org.egov.fieldwatch.engine.MedicineSource.WrongAge;
import org.springframework.stereotype.Component;

/**
 * Children who got a medicine or a dose that is not meant for their age. A baby given the tablet for older children gets twice the dose,
 * an older child given the baby tablet gets half of it. One flag per worker and day, raised as soon as the records arrive.
 */
@Component
public class MedicineAgeCheck implements Check {
    private final IntFunction<List<WrongAge>> wrongAges;
    private final CampaignDay clock;
    private final FieldWatchProperties properties;

    MedicineAgeCheck(MedicineSource source, CampaignDay clock, FieldWatchProperties properties) {
        this.wrongAges = source::wrongAges;
        this.clock = clock;
        this.properties = properties;
    }

    @Override
    public String name() {
        return "medicine_age";
    }

    @Override
    public List<Finding> run(List<Delivery> deliveries, Rule rule, String campaign, ZoneId zone) {
        return evaluate(wrongAges.apply(rule.intParam("tolerance_months")), deliveries, clock.now(), properties.day(), rule, campaign);
    }

    /** The whole check, with everything passed in, so it can be tested without a database or a clock. */
    static List<Finding> evaluate(List<WrongAge> wrongAges, List<Delivery> arrived, Instant now, LocalDate day, Rule rule, String campaign) {
        int limit = rule.intParam("max_children");
        Map<String, List<WrongAge>> byWorker = wrongAges.stream().filter(w -> !w.arrivedAt().isAfter(now))
                .collect(Collectors.groupingBy(WrongAge::workerRef));
        Map<String, Long> children = arrived.stream().collect(Collectors.groupingBy(Delivery::workerRef, Collectors.counting()));
        List<Finding> findings = new ArrayList<>();
        byWorker.forEach((worker, wrong) -> {
            if (wrong.size() <= limit) return;
            List<WrongAge> inOrder = wrong.stream().sorted(Comparator.comparing(WrongAge::occurredAt)).toList();
            WrongAge crossed = inOrder.get(limit);
            int tooYoung = (int) wrong.stream().filter(WrongAge::tooYoung).count();
            Map<String, Object> evidence = new HashMap<>();
            evidence.put("too_young_for_the_medicine", tooYoung);
            evidence.put("too_old_for_the_medicine", wrong.size() - tooYoung);
            evidence.put("children_that_day", children.getOrDefault(worker, 0L));
            evidence.put("first_at", inOrder.get(0).occurredAt().toString());
            findings.add(new Finding(rule, campaign, worker, crossed.areaPath(), day, BigDecimal.valueOf(wrong.size()),
                    BigDecimal.valueOf(limit), crossed.occurredAt(), evidence));
        });
        return findings;
    }
}
