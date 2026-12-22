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
import org.egov.fieldwatch.engine.ClockSource;
import org.egov.fieldwatch.engine.ClockSource.Ahead;
import org.springframework.stereotype.Component;

/**
 * A phone whose clock is ahead. Its records carry a time that had not come yet when they reached the server. The other checks
 * cannot use them, so without this flag such a worker would look fine. One flag per worker and day, as soon as they arrive.
 */
@Component
public class PhoneClockCheck implements Check {
    private final ClockSource source;
    private final CampaignDay clock;
    private final FieldWatchProperties properties;

    PhoneClockCheck(ClockSource source, CampaignDay clock, FieldWatchProperties properties) {
        this.source = source;
        this.clock = clock;
        this.properties = properties;
    }

    @Override
    public String name() {
        return "phone_clock";
    }

    @Override
    public List<Finding> run(List<Delivery> deliveries, Rule rule, String campaign, ZoneId zone) {
        return evaluate(source.records(), clock.now(), properties.day(), rule, campaign);
    }

    /** The whole check, with everything passed in, so it can be tested without a database or a clock. */
    static List<Finding> evaluate(List<Ahead> records, Instant now, LocalDate day, Rule rule, String campaign) {
        Duration spare = Duration.ofMinutes(rule.intParam("spare_minutes"));
        int limit = rule.intParam("max_records");
        Map<String, List<Ahead>> byWorker = records.stream().filter(r -> !r.arrivedAt().isAfter(now) && ahead(r).compareTo(spare) > 0)
                .collect(Collectors.groupingBy(Ahead::workerRef));
        List<Finding> findings = new ArrayList<>();
        byWorker.forEach((worker, wrong) -> {
            if (wrong.size() <= limit) return;
            List<Ahead> inOrder = wrong.stream().sorted(Comparator.comparing(Ahead::arrivedAt)).toList();
            Ahead crossed = inOrder.get(limit);
            Map<String, Object> evidence = new HashMap<>();
            evidence.put("records_not_checked", wrong.size());
            evidence.put("most_minutes_ahead", wrong.stream().mapToLong(r -> ahead(r).toMinutes()).max().orElse(0));
            evidence.put("first_arrived_at", inOrder.get(0).arrivedAt().toString());
            findings.add(new Finding(rule, campaign, worker, crossed.areaPath(), day, BigDecimal.valueOf(wrong.size()),
                    BigDecimal.valueOf(limit), crossed.arrivedAt(), evidence)); // server time: the phone's is wrong
        });
        return findings;
    }

    private static Duration ahead(Ahead r) {
        return Duration.between(r.arrivedAt(), r.savedAt());
    }
}
