package org.egov.fieldwatch.checks.signals;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import org.egov.fieldwatch.checks.Areas;
import org.egov.fieldwatch.checks.Delivery;
import org.egov.fieldwatch.checks.Measure;
import org.egov.fieldwatch.checks.Reading;
import org.egov.fieldwatch.checks.Signal;
import org.egov.fieldwatch.checks.SignalInfo;
import org.egov.fieldwatch.checks.SignalInput;
import org.egov.fieldwatch.checks.Subject;
import org.egov.fieldwatch.engine.SyncSource;
import org.springframework.stereotype.Component;

/**
 * How long a worker's records were off the server. One reading per worker covers both cases:
 * <ul>
 * <li>Late: the longest time a record of the day took to arrive. Seen only once it arrives.</li>
 * <li>No sync: the worker worked the day before, but nothing of theirs arrived during the whole day, while others in
 * their block did work. Measured at midnight. If their records arrive later, the longer of the two counts.</li>
 * </ul>
 * The evidence also holds the area's usual wait, so a reviewer, or later a model, can compare the worker with the area.
 */
@Component
@RequiredArgsConstructor
public class WorkerSyncs implements Signal {
    private static final String METRIC = "hours_without_sync";
    private static final BigDecimal HOUR_MS = BigDecimal.valueOf(3_600_000);
    private static final SignalInfo INFO = SignalInfo.builder().code("worker_syncs").subject(Subject.WORKER)
            .description("Longest time a worker's records were off the server")
            .param(SignalInfo.Param.flag("flag_no_sync", "Also a worker with no sync all day, while others in the block worked", true))
            .metric(new SignalInfo.Metric(METRIC, "hours", 1, 240))
            .build();

    private final SyncSource source;

    @Override
    public SignalInfo info() {
        return INFO;
    }

    @Override
    public List<Reading> read(SignalInput in) {
        return readings(in.flag("flag_no_sync") ? source.workers().values() : List.of(), in);
    }

    static List<Reading> readings(Collection<SyncSource.Worker> workers, SignalInput in) {
        Map<String, BigDecimal> areaP90 = areaP90(in.arrived());
        Map<String, Reading> readings = new LinkedHashMap<>();
        in.arrived().stream().collect(Collectors.groupingBy(Delivery::workerRef))
                .forEach((worker, items) -> readings.put(worker, longestWait(worker, items, areaP90, in)));
        if (!in.dayIsOver()) return new ArrayList<>(readings.values());

        Map<String, Set<String>> workersByBlock = new HashMap<>();
        in.arrived().forEach(d -> workersByBlock.computeIfAbsent(Areas.block(d.areaPath()), k -> new HashSet<>()).add(d.workerRef()));
        for (SyncSource.Worker w : workers) {
            if (!w.workedDayBefore()) continue;
            if (w.syncs().stream().anyMatch(t -> !t.isBefore(in.dayStart()) && t.isBefore(in.dayEnd()))) continue;
            Set<String> others = new HashSet<>(workersByBlock.getOrDefault(Areas.block(w.areaPath()), Set.of()));
            others.remove(w.workerRef());
            if (others.isEmpty()) continue; // nobody worked in the block: a rest day, or the round is over
            readings.merge(w.workerRef(), silent(w, others.size(), in), (late, silent) -> together(late, silent, in));
        }
        return new ArrayList<>(readings.values());
    }

    /** The record that waited longest. The time is when the first record passed the limit. */
    private static Reading longestWait(String worker, List<Delivery> items, Map<String, BigDecimal> areaP90, SignalInput in) {
        Duration limit = limit(in);
        List<Delivery> late = items.stream().filter(d -> wait(d).compareTo(limit) > 0).toList();
        Delivery longest = items.stream().max(Comparator.comparing(WorkerSyncs::wait)).orElseThrow();
        Instant crossed = late.stream().map(d -> d.occurredAt().plus(limit)).min(Comparator.naturalOrder()).orElse(longest.arrivedAt());
        Map<String, Object> evidence = new LinkedHashMap<>();
        evidence.put("record_saved_at", longest.occurredAt().toString());
        evidence.put("record_arrived_at", longest.arrivedAt().toString());
        evidence.put("wait_hours", hours(wait(longest)));
        evidence.put("late_records", late.size());
        evidence.put("records_that_day", items.size());
        evidence.put("area_p90_wait_hours", areaP90.get(longest.areaPath()));
        return Reading.builder().workerRef(worker).areaPath(longest.areaPath()).day(in.day()).at(crossed).evidence(evidence)
                .metrics(Map.of(METRIC, measure(wait(longest)))).build();
    }

    private static Reading silent(SyncSource.Worker w, int others, SignalInput in) {
        Instant since = w.lastSyncBefore() != null ? w.lastSyncBefore() : in.dayStart().minus(Duration.ofDays(1));
        Duration silent = Duration.between(since, in.dayEnd());
        Instant back = w.syncs().stream().filter(t -> !t.isBefore(in.dayEnd()) && !t.isAfter(in.now())).findFirst().orElse(null);
        Map<String, Object> evidence = new LinkedHashMap<>();
        evidence.put("no_sync_on_day", true);
        evidence.put("hours_without_sync", hours(silent));
        evidence.put("last_sync_before_day", w.lastSyncBefore() == null ? null : w.lastSyncBefore().toString());
        evidence.put("came_back_at", back == null ? null : back.toString());
        evidence.put("others_working_in_block", others);
        return Reading.builder().workerRef(w.workerRef()).areaPath(w.areaPath()).day(in.day()).at(in.dayEnd()).evidence(evidence)
                .metrics(Map.of(METRIC, measure(silent))).build();
    }

    /** A silent worker whose records came later. Without a late record only the silence counts. */
    private static Reading together(Reading late, Reading silent, SignalInput in) {
        Measure wait = late.metrics().get(METRIC), quiet = silent.metrics().get(METRIC);
        if (wait.value().compareTo(in.limit(METRIC, Subject.WORKER)) <= 0) return silent;
        Map<String, Object> evidence = new LinkedHashMap<>(silent.evidence());
        evidence.putAll(late.evidence());
        return Reading.builder().workerRef(late.workerRef()).areaPath(late.areaPath()).day(in.day()).evidence(evidence)
                .at(late.at().isBefore(silent.at()) ? late.at() : silent.at())
                .metrics(Map.of(METRIC, wait.value().compareTo(quiet.value()) > 0 ? wait : quiet)).build();
    }

    /** The wait that 90% of the area's records stayed under, in hours. */
    private static Map<String, BigDecimal> areaP90(List<Delivery> arrived) {
        Map<String, BigDecimal> result = new HashMap<>();
        arrived.stream().collect(Collectors.groupingBy(Delivery::areaPath)).forEach((area, items) -> {
            List<Duration> waits = items.stream().map(WorkerSyncs::wait).sorted().toList();
            result.put(area, hours(waits.get((int) Math.ceil(0.9 * waits.size()) - 1)));
        });
        return result;
    }

    private static Duration limit(SignalInput in) {
        return Duration.ofMillis(in.limit(METRIC, Subject.WORKER).multiply(HOUR_MS).longValue());
    }

    private static Duration wait(Delivery d) {
        return Duration.between(d.occurredAt(), d.arrivedAt());
    }

    /** Compared to the exact millisecond, shown in tenths of an hour. */
    private static Measure measure(Duration d) {
        return Measure.of(BigDecimal.valueOf(d.toMillis()).divide(HOUR_MS, 8, RoundingMode.HALF_UP), hours(d));
    }

    private static BigDecimal hours(Duration d) {
        return BigDecimal.valueOf(d.toMillis()).divide(HOUR_MS, 1, RoundingMode.HALF_UP);
    }
}
