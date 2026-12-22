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
import java.util.TreeMap;
import java.util.stream.Collectors;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.engine.CampaignDay;
import org.egov.fieldwatch.engine.WarehouseSource;
import org.egov.fieldwatch.engine.WarehouseSource.Count;
import org.springframework.stereotype.Component;

/**
 * A warehouse where the stock counted by hand differs from what the records say should be there. The flag is about the area,
 * not a worker, and shows the product with the largest difference. Uses the last count of the day, so a recount can clear it.
 */
@Component
public class WarehouseCountCheck implements Check {
    private final WarehouseSource source;
    private final CampaignDay clock;
    private final FieldWatchProperties properties;

    WarehouseCountCheck(WarehouseSource source, CampaignDay clock, FieldWatchProperties properties) {
        this.source = source;
        this.clock = clock;
        this.properties = properties;
    }

    @Override
    public String name() {
        return "warehouse_count";
    }

    @Override
    public List<Finding> run(List<Delivery> deliveries, Rule rule, String campaign, ZoneId zone) {
        Instant dayEnd = properties.day().plusDays(1).atStartOfDay(zone).toInstant();
        return clock.now().isBefore(dayEnd) ? List.of() : evaluate(source.counts(), properties.day(), rule, campaign);
    }

    /** The whole check, with everything passed in, so it can be tested without a database or a clock. */
    static List<Finding> evaluate(List<Count> counts, LocalDate day, Rule rule, String campaign) {
        List<Finding> findings = new ArrayList<>();
        Map<String, List<Count>> byArea = counts.stream().collect(Collectors.groupingBy(Count::areaPath, TreeMap::new, Collectors.toList()));
        byArea.forEach((area, all) -> {
            List<Count> wrong = all.stream().filter(c -> difference(c) > allowed(c, rule))
                    .sorted(Comparator.comparingLong(WarehouseCountCheck::difference).reversed().thenComparing(Count::product)).toList();
            if (wrong.isEmpty()) return;
            Count worst = wrong.get(0);
            Map<String, Object> evidence = new HashMap<>();
            evidence.put("packs_in_the_records", worst.expected());
            evidence.put("packs_counted", worst.counted());
            evidence.put("fewer_than_recorded", worst.counted() < worst.expected());
            evidence.put("records_below_zero", worst.expected() < 0);
            evidence.put("counts_that_differ", wrong.size());
            evidence.put("counts_that_day", all.size());
            findings.add(new Finding(rule, campaign, null, area, day, BigDecimal.valueOf(difference(worst)),
                    BigDecimal.valueOf(allowed(worst, rule)), worst.countedAt(), evidence));
        });
        return findings;
    }

    private static long difference(Count c) {
        return Math.abs(c.counted() - c.expected());
    }

    /** A share of what should be there, and never less than min_units, so a few packs in a small store do not count. */
    private static long allowed(Count c, Rule rule) {
        return Math.max(rule.intParam("min_units"), Math.max(0, c.expected()) * rule.intParam("max_difference_pct") / 100);
    }
}
