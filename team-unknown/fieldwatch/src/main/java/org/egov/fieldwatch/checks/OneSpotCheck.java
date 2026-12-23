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
import java.util.stream.Collectors;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.engine.CampaignDay;
import org.egov.fieldwatch.engine.SpotSource;
import org.egov.fieldwatch.engine.SpotSource.Spot;
import org.springframework.stereotype.Component;

/**
 * Many homes recorded from one and the same place, although medicine should be brought from door to door. The records may have
 * been typed in together somewhere else. Counted once the day is over. Where most workers of a block do the same, the medicine is
 * given at fixed points such as schools, so nobody there is flagged. A block with few workers has no usual way, so it is not skipped.
 * Homes that this same worker registered at that place earlier are no excuse: those may have been made up there as well.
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
        List<WorkerDay> workers = spots.stream().collect(Collectors.groupingBy(Spot::workerRef)).values().stream().map(WorkerDay::of).toList();
        Map<String, List<Integer>> shares = workers.stream().collect(Collectors.groupingBy(WorkerDay::block,
                Collectors.mapping(WorkerDay::share, Collectors.toList())));
        List<Finding> findings = new ArrayList<>();
        for (WorkerDay worker : workers) {
            Spot busiest = worker.busiest();
            if (busiest.homesAtSpot() <= maxHomes || busiest.homesAtSpot() * 100L <= (long) maxShare * worker.homes()) continue;
            List<Integer> block = shares.get(worker.block()).stream().sorted().toList();
            int usual = block.get((block.size() - 1) / 2);
            if (block.size() >= rule.intParam("min_block_workers") && usual > maxShare) continue;
            if (closeNeighbours(busiest) || stuckPosition(busiest, rule.intParam("min_seconds_per_home"))) continue;
            Map<String, Object> evidence = new HashMap<>();
            evidence.put("homes_at_the_spot", busiest.homesAtSpot());
            evidence.put("homes_that_day", worker.homes());
            evidence.put("deliveries_at_the_spot", busiest.childrenAtSpot());
            evidence.put("first_at", busiest.firstAt().toString());
            evidence.put("last_at", busiest.lastAt().toString());
            evidence.put("usual_share_in_block_pct", usual);
            evidence.put("minutes_between_homes", Math.round(busiest.minutesBetweenHomes() * 10) / 10.0);
            evidence.put("homes_same_worker_registered_there", busiest.ownHomes());
            findings.add(new Finding(rule, campaign, busiest.workerRef(), busiest.areaPath(), day, BigDecimal.valueOf(busiest.homesAtSpot()),
                    BigDecimal.valueOf(maxHomes), busiest.lastAt(), evidence));
        }
        return findings;
    }

    /** Most of these homes were registered right there by other workers, so they really are that close together. */
    private static boolean closeNeighbours(Spot spot) {
        return spot.othersHomes() * 2 > spot.homesAtSpot();
    }

    /** The phone repeated one position, so it does not show where the worker was. Homes that follow each other too fast stay suspicious. */
    private static boolean stuckPosition(Spot spot, int minSeconds) {
        return spot.positions() * 10 <= spot.childrenAtSpot() && spot.minutesBetweenHomes() * 60 >= minSeconds;
    }

    /** A worker's busiest spot of the day, and all their homes in every area. */
    private record WorkerDay(Spot busiest, int homes) {
        static WorkerDay of(List<Spot> areas) {
            return new WorkerDay(areas.stream().max(Comparator.comparingInt(Spot::homesAtSpot)).orElseThrow(),
                    areas.stream().mapToInt(Spot::homes).sum());
        }

        String block() {
            return LateSyncCheck.block(busiest.areaPath());
        }

        int share() {
            return Math.round(100f * busiest.homesAtSpot() / homes);
        }
    }
}
