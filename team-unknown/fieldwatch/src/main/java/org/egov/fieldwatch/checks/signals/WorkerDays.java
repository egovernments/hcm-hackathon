package org.egov.fieldwatch.checks.signals;

import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.egov.fieldwatch.checks.Delivery;
import org.egov.fieldwatch.checks.Measure;
import org.egov.fieldwatch.checks.Reading;
import org.egov.fieldwatch.checks.Signal;
import org.egov.fieldwatch.checks.SignalInfo;
import org.egov.fieldwatch.checks.SignalInput;
import org.egov.fieldwatch.checks.Subject;
import org.egov.fieldwatch.checks.WorkerPatterns;
import org.springframework.stereotype.Component;

/** The shape of a worker's day: how long it was, how many areas, how evenly and how late the records came. Rules learned from a campaign use it. */
@Component
public class WorkerDays implements Signal {
    private static final SignalInfo INFO = SignalInfo.builder().code("worker_day").subject(Subject.WORKER)
            .description("The shape of a worker's day, by the time on the phone")
            .param(new SignalInfo.Param(WorkerPatterns.MIN_DELIVERIES, "A shorter day says too little and is left out", 1, 200, 10))
            .param(new SignalInfo.Param("window_minutes", "Length of the last part of the day", 1, 240, 60))
            .metric(new SignalInfo.Metric("areas", "areas", 1, 100))
            .metric(new SignalInfo.Metric("hours_worked", "hours", 1, 24))
            .metric(new SignalInfo.Metric("longest_gap_minutes", "minutes", 1, 1440))
            .metric(new SignalInfo.Metric("even_gaps_pct", "%", 0, 100))
            .metric(new SignalInfo.Metric("last_window_pct", "%", 0, 100))
            .build();

    @Override
    public SignalInfo info() {
        return INFO;
    }

    @Override
    public boolean readsEveryWorker() {
        return true;
    }

    @Override
    public List<Reading> read(SignalInput in) {
        Duration window = Duration.ofMinutes(in.number("window_minutes"));
        List<Reading> readings = new ArrayList<>();
        WorkerPatterns.days(in.arrived(), in.zone(), in.number(WorkerPatterns.MIN_DELIVERIES)).forEach((key, day) -> {
            Delivery first = day.get(0), last = day.get(day.size() - 1);
            Instant lastPart = last.occurredAt().minus(window);
            Map<String, Measure> metrics = Map.of(
                    "areas", Measure.of(day.stream().map(Delivery::areaPath).distinct().count()),
                    "hours_worked", Measure.of(Duration.between(first.occurredAt(), last.occurredAt()).toHours()),
                    "longest_gap_minutes", Measure.of(longestGap(day) / 60),
                    "even_gaps_pct", Measure.of(evenGaps(day)),
                    "last_window_pct", percent(day.stream().filter(d -> !d.occurredAt().isBefore(lastPart)).count(), day));
            readings.add(Reading.builder().workerRef(key.worker()).areaPath(last.areaPath()).day(key.day()).at(last.occurredAt()).metrics(metrics)
                    .evidence(Map.of("deliveries", day.size(), "first_record", first.occurredAt().toString(), "last_record", last.occurredAt().toString()))
                    .build());
        });
        return readings;
    }

    private static long longestGap(List<Delivery> day) {
        long longest = 0;
        for (int i = 1; i < day.size(); i++) longest = Math.max(longest, seconds(day, i));
        return longest;
    }

    /** Percent of records that come after exactly the same number of seconds as the one before. */
    private static BigDecimal evenGaps(List<Delivery> day) {
        if (day.size() < 3) return BigDecimal.ZERO;
        int same = 0;
        for (int i = 2; i < day.size(); i++) {
            long gap = seconds(day, i);
            if (gap > 0 && gap == seconds(day, i - 1)) same++;
        }
        return BigDecimal.valueOf(100L * same / (day.size() - 2));
    }

    private static long seconds(List<Delivery> day, int i) {
        return Duration.between(day.get(i - 1).occurredAt(), day.get(i).occurredAt()).toSeconds();
    }

    private static Measure percent(long part, List<Delivery> day) {
        return Measure.of(100 * part / day.size());
    }
}
