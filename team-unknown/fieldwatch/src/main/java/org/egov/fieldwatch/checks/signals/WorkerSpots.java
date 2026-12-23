package org.egov.fieldwatch.checks.signals;

import java.math.BigDecimal;
import java.math.MathContext;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import org.egov.fieldwatch.checks.Areas;
import org.egov.fieldwatch.checks.Measure;
import org.egov.fieldwatch.checks.Reading;
import org.egov.fieldwatch.checks.Signal;
import org.egov.fieldwatch.checks.SignalInfo;
import org.egov.fieldwatch.checks.SignalInput;
import org.egov.fieldwatch.checks.Subject;
import org.egov.fieldwatch.engine.SpotSource;
import org.egov.fieldwatch.engine.SpotSource.Spot;
import org.springframework.stereotype.Component;

/**
 * Each worker's busiest place of the day. Homes that this same worker registered at that place earlier are shown but are no excuse:
 * those may have been made up there as well. Measured once the day is over.
 */
@Component
@RequiredArgsConstructor
public class WorkerSpots implements Signal {
    private static final SignalInfo INFO = SignalInfo.builder().code("worker_spots").subject(Subject.WORKER)
            .description("The place, a square of about 11 metres, where a worker recorded the most homes")
            .metric(new SignalInfo.Metric("homes_at_spot", "homes", 1, 1000))
            .metric(new SignalInfo.Metric("spot_share_pct", "% of the worker's homes that day", 0, 100))
            .metric(new SignalInfo.Metric("block_workers", "workers in the block", 1, 1000))
            .metric(new SignalInfo.Metric("block_usual_share_pct", "% at one spot for the usual worker of the block", 0, 100))
            .metric(new SignalInfo.Metric("neighbours_share_pct", "% of the homes registered right there by other workers", 0, 100))
            .metric(new SignalInfo.Metric("records_per_position", "records for each position the phone gave", 1, 1000))
            .metric(new SignalInfo.Metric("seconds_per_home", "seconds", 0, 7200))
            .build();

    private final SpotSource source;

    @Override
    public SignalInfo info() {
        return INFO;
    }

    @Override
    public List<Reading> read(SignalInput in) {
        return in.dayIsOver() ? readings(source.spots(), in) : List.of();
    }

    static List<Reading> readings(List<Spot> spots, SignalInput in) {
        List<WorkerDay> workers = spots.stream().collect(Collectors.groupingBy(Spot::workerRef)).values().stream().map(WorkerDay::of).toList();
        Map<String, List<Integer>> shares = workers.stream().collect(Collectors.groupingBy(WorkerDay::block,
                Collectors.mapping(WorkerDay::share, Collectors.toList())));
        List<Reading> readings = new ArrayList<>();
        for (WorkerDay worker : workers) {
            Spot spot = worker.busiest();
            List<Integer> block = shares.get(worker.block()).stream().sorted().toList();
            int usual = block.get((block.size() - 1) / 2);
            Map<String, Measure> metrics = Map.of(
                    "homes_at_spot", Measure.of(spot.homesAtSpot()),
                    "spot_share_pct", Measure.of(ratio(100L * spot.homesAtSpot(), worker.homes())),
                    "block_workers", Measure.of(block.size()),
                    "block_usual_share_pct", Measure.of(usual),
                    "neighbours_share_pct", Measure.of(ratio(100L * spot.othersHomes(), spot.homesAtSpot())),
                    "records_per_position", Measure.of(ratio(spot.childrenAtSpot(), spot.positions())),
                    "seconds_per_home", Measure.of(BigDecimal.valueOf(spot.minutesBetweenHomes() * 60)));
            readings.add(Reading.builder().workerRef(spot.workerRef()).areaPath(spot.areaPath()).day(in.day()).at(spot.lastAt())
                    .metrics(metrics).evidence(evidence(spot, worker, usual)).build());
        }
        return readings;
    }

    private static Map<String, Object> evidence(Spot spot, WorkerDay worker, int usual) {
        Map<String, Object> evidence = new HashMap<>();
        evidence.put("homes_at_the_spot", spot.homesAtSpot());
        evidence.put("homes_that_day", worker.homes());
        evidence.put("deliveries_at_the_spot", spot.childrenAtSpot());
        evidence.put("first_at", spot.firstAt().toString());
        evidence.put("last_at", spot.lastAt().toString());
        evidence.put("usual_share_in_block_pct", usual);
        evidence.put("minutes_between_homes", Math.round(spot.minutesBetweenHomes() * 10) / 10.0);
        evidence.put("homes_same_worker_registered_there", spot.ownHomes());
        return evidence;
    }

    private static BigDecimal ratio(long part, long whole) {
        return whole == 0 ? BigDecimal.ZERO : BigDecimal.valueOf(part).divide(BigDecimal.valueOf(whole), MathContext.DECIMAL64);
    }

    /** A worker's busiest spot of the day, and all their homes in every area. */
    private record WorkerDay(Spot busiest, int homes) {
        static WorkerDay of(List<Spot> areas) {
            return new WorkerDay(areas.stream().max(Comparator.comparingInt(Spot::homesAtSpot)).orElseThrow(),
                    areas.stream().mapToInt(Spot::homes).sum());
        }

        String block() {
            return Areas.block(busiest.areaPath());
        }

        int share() {
            return Math.round(100f * busiest.homesAtSpot() / homes);
        }
    }
}
