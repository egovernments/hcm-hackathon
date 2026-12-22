package org.egov.fieldwatch.checks;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Supplier;
import java.util.stream.Collectors;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.engine.CampaignDay;
import org.egov.fieldwatch.engine.SyncSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

/**
 * Records that reached the server late, or not at all. One flag per worker and day covers both:
 * <ul>
 * <li>Late: a record of the day took longer than max_wait_hours to arrive. Seen only once it arrives.</li>
 * <li>No sync: the worker worked the day before, but nothing of theirs arrived during the whole day, while others in
 * their block did work. Checked at midnight. If their records arrive later, the same flag gets the wait added.</li>
 * </ul>
 * Each flag also holds the area's usual wait, so a reviewer, or later a model, can compare the worker with the area.
 */
@Component
public class LateSyncCheck implements Check {
    private static final BigDecimal HOUR_MS = BigDecimal.valueOf(3_600_000);

    private final Supplier<Collection<SyncSource.Worker>> workers;
    private final Supplier<Instant> now;
    private final Supplier<LocalDate> day;

    @Autowired
    LateSyncCheck(SyncSource history, CampaignDay clock, FieldWatchProperties properties) {
        this(() -> history.workers().values(), clock::now, properties::day);
    }

    /** Where the workers' syncs, the campaign time and the campaign day come from. Tests pass their own. */
    public LateSyncCheck(Supplier<Collection<SyncSource.Worker>> workers, Supplier<Instant> now, Supplier<LocalDate> day) {
        this.workers = workers;
        this.now = now;
        this.day = day;
    }

    @Override
    public String name() {
        return "late_sync";
    }

    @Override
    public List<Finding> run(List<Delivery> deliveries, Rule rule, String campaign, ZoneId zone) {
        boolean noSync = Boolean.TRUE.equals(rule.params().get("flag_no_sync"));
        return evaluate(deliveries, noSync ? workers.get() : List.of(), now.get(), day.get(), rule, campaign, zone);
    }

    /** The whole check, with everything passed in, so it can be tested without a database or a clock. */
    static List<Finding> evaluate(List<Delivery> arrived, Collection<SyncSource.Worker> workers, Instant now, LocalDate day,
                                  Rule rule, String campaign, ZoneId zone) {
        int limit = rule.intParam("max_wait_hours");
        Duration maxWait = Duration.ofHours(limit);
        Instant dayStart = day.atStartOfDay(zone).toInstant(), dayEnd = day.plusDays(1).atStartOfDay(zone).toInstant();
        Map<String, List<Delivery>> byWorker = arrived.stream().collect(Collectors.groupingBy(Delivery::workerRef));
        Map<String, BigDecimal> areaP90 = areaP90(arrived);
        Map<String, Set<String>> workersByBlock = new HashMap<>();
        arrived.forEach(d -> workersByBlock.computeIfAbsent(block(d.areaPath()), k -> new HashSet<>()).add(d.workerRef()));

        Map<String, Finding> findings = new LinkedHashMap<>();
        byWorker.forEach((worker, items) -> {
            List<Delivery> late = items.stream()
                    .filter(d -> Duration.between(d.occurredAt(), d.arrivedAt()).compareTo(maxWait) > 0).toList();
            if (late.isEmpty()) return;
            Delivery longest = late.stream().max(Comparator.comparing(d -> Duration.between(d.occurredAt(), d.arrivedAt()))).get();
            Instant crossed = late.stream().map(d -> d.occurredAt().plus(maxWait)).min(Comparator.naturalOrder()).get();
            BigDecimal wait = hours(Duration.between(longest.occurredAt(), longest.arrivedAt()));
            Map<String, Object> evidence = new LinkedHashMap<>();
            evidence.put("record_saved_at", longest.occurredAt().toString());
            evidence.put("record_arrived_at", longest.arrivedAt().toString());
            evidence.put("wait_hours", wait);
            evidence.put("late_records", late.size());
            evidence.put("records_that_day", items.size());
            evidence.put("area_p90_wait_hours", areaP90.get(longest.areaPath()));
            findings.put(worker, new Finding(rule, campaign, worker, longest.areaPath(), day, wait, BigDecimal.valueOf(limit),
                    crossed, evidence));
        });

        if (!now.isBefore(dayEnd)) {
            for (SyncSource.Worker w : workers) {
                if (!w.workedDayBefore()) continue;
                if (w.syncs().stream().anyMatch(t -> !t.isBefore(dayStart) && t.isBefore(dayEnd))) continue;
                Set<String> others = new HashSet<>(workersByBlock.getOrDefault(block(w.areaPath()), Set.of()));
                others.remove(w.workerRef());
                if (others.isEmpty()) continue; // nobody worked in the block: a rest day, or the round is over
                Instant since = w.lastSyncBefore() != null ? w.lastSyncBefore() : dayStart.minus(Duration.ofDays(1));
                BigDecimal silent = hours(Duration.between(since, dayEnd));
                Instant back = w.syncs().stream().filter(t -> !t.isBefore(dayEnd) && !t.isAfter(now)).findFirst().orElse(null);
                Finding lateOne = findings.get(w.workerRef());
                Map<String, Object> evidence = new LinkedHashMap<>();
                evidence.put("no_sync_on_day", true);
                evidence.put("hours_without_sync", silent);
                evidence.put("last_sync_before_day", w.lastSyncBefore() == null ? null : w.lastSyncBefore().toString());
                evidence.put("came_back_at", back == null ? null : back.toString());
                evidence.put("others_working_in_block", others.size());
                BigDecimal measured = silent;
                Instant eventAt = dayEnd;
                String area = w.areaPath();
                if (lateOne != null) {
                    evidence.putAll(lateOne.evidence());
                    measured = measured.max(lateOne.measured());
                    eventAt = lateOne.eventAt().isBefore(eventAt) ? lateOne.eventAt() : eventAt;
                    area = lateOne.areaPath();
                }
                findings.put(w.workerRef(), new Finding(rule, campaign, w.workerRef(), area, day, measured,
                        BigDecimal.valueOf(limit), eventAt, evidence));
            }
        }
        return new ArrayList<>(findings.values());
    }

    /** "d1/b1/v1/" belongs to block "d1/b1/". A path with one level is its own block. */
    static String block(String areaPath) {
        String trimmed = areaPath.endsWith("/") ? areaPath.substring(0, areaPath.length() - 1) : areaPath;
        int cut = trimmed.lastIndexOf('/');
        return cut < 0 ? areaPath : trimmed.substring(0, cut + 1);
    }

    /** The wait that 90% of the area's records stayed under, in hours. */
    private static Map<String, BigDecimal> areaP90(List<Delivery> arrived) {
        Map<String, BigDecimal> result = new HashMap<>();
        arrived.stream().collect(Collectors.groupingBy(Delivery::areaPath)).forEach((area, items) -> {
            List<Duration> waits = items.stream().map(d -> Duration.between(d.occurredAt(), d.arrivedAt())).sorted().toList();
            result.put(area, hours(waits.get((int) Math.ceil(0.9 * waits.size()) - 1)));
        });
        return result;
    }

    private static BigDecimal hours(Duration d) {
        return BigDecimal.valueOf(d.toMillis()).divide(HOUR_MS, 1, RoundingMode.HALF_UP);
    }
}
