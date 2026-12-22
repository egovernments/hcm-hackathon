package org.egov.fieldwatch.checks;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.engine.CampaignDay;
import org.egov.fieldwatch.engine.SpotSource;
import org.egov.fieldwatch.engine.SpotSource.Spot;
import org.springframework.stereotype.Component;

/**
 * Many homes recorded from one and the same place, although medicine should be brought from door to door. The records may have
 * been typed in together somewhere else. Counted once the day is over. Each flag holds the block's usual share, because a
 * whole block that gives medicine at a fixed point, such as a school, is not one worker's problem.
 */
@Component
public class OneSpotCheck implements Check {
    private final SpotSource source;
    private final CampaignDay clock;
    private final FieldWatchProperties properties;

    OneSpotCheck(SpotSource source, CampaignDay clock, FieldWatchProperties properties) {
        this.source = source;
        this.clock = clock;
        this.properties = properties;
    }

    @Override
    public String name() {
        return "one_spot";
    }

    @Override
    public List<Finding> run(List<Delivery> deliveries, Rule rule, String campaign, ZoneId zone) {
        Instant dayEnd = properties.day().plusDays(1).atStartOfDay(zone).toInstant();
        return clock.now().isBefore(dayEnd) ? List.of() : evaluate(source.spots(), properties.day(), rule, campaign);
    }

    /** The whole check, with everything passed in, so it can be tested without a database or a clock. */
    static List<Finding> evaluate(List<Spot> spots, LocalDate day, Rule rule, String campaign) {
        int maxHomes = rule.intParam("max_homes"), maxShare = rule.intParam("max_spot_share_pct");
        Map<String, List<Spot>> byWorker = spots.stream().collect(Collectors.groupingBy(Spot::workerRef));
        Map<String, List<Integer>> shares = spots.stream().collect(Collectors.groupingBy(s -> LateSyncCheck.block(s.areaPath()),
                Collectors.mapping(OneSpotCheck::share, Collectors.toList())));
        List<Finding> findings = new ArrayList<>();
        byWorker.forEach((worker, areas) -> {
            Spot busiest = areas.stream().max((a, b) -> Integer.compare(a.homesAtSpot(), b.homesAtSpot())).orElseThrow();
            int homes = areas.stream().mapToInt(Spot::homes).sum();
            if (busiest.homesAtSpot() <= maxHomes || busiest.homesAtSpot() * 100L <= (long) maxShare * homes) return;
            List<Integer> block = shares.get(LateSyncCheck.block(busiest.areaPath())).stream().sorted().toList();
            Map<String, Object> evidence = new HashMap<>();
            evidence.put("homes_at_the_spot", busiest.homesAtSpot());
            evidence.put("homes_that_day", homes);
            evidence.put("deliveries_at_the_spot", busiest.childrenAtSpot());
            evidence.put("first_at", busiest.firstAt().toString());
            evidence.put("last_at", busiest.lastAt().toString());
            evidence.put("usual_share_in_block_pct", block.get((block.size() - 1) / 2));
            findings.add(new Finding(rule, campaign, worker, busiest.areaPath(), day, BigDecimal.valueOf(busiest.homesAtSpot()),
                    BigDecimal.valueOf(maxHomes), busiest.lastAt(), evidence));
        });
        return findings;
    }

    private static int share(Spot s) {
        return Math.round(100f * s.homesAtSpot() / s.homes());
    }
}
