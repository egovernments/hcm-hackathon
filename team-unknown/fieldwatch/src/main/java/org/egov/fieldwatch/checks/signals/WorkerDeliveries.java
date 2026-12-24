package org.egov.fieldwatch.checks.signals;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import org.egov.fieldwatch.checks.Delivery;
import org.egov.fieldwatch.checks.Measure;
import org.egov.fieldwatch.checks.Measure.Step;
import org.egov.fieldwatch.checks.Reading;
import org.egov.fieldwatch.checks.Signal;
import org.egov.fieldwatch.checks.SignalInfo;
import org.egov.fieldwatch.checks.SignalInput;
import org.egov.fieldwatch.checks.Subject;
import org.springframework.stereotype.Component;

/** When each worker recorded their deliveries: how many, how fast, and how many outside working hours. Use this class as the pattern for a new signal. */
@Component
public class WorkerDeliveries implements Signal {
    private static final SignalInfo INFO = SignalInfo.builder().code("worker_deliveries").subject(Subject.WORKER)
            .description("A worker's successful deliveries of one day, by the time on the phone")
            .param(new SignalInfo.Param("window_minutes", "Length of the busiest period", 1, 240, 10))
            .param(new SignalInfo.Param("start_hour", "Working hours start", 0, 23, 9))
            .param(new SignalInfo.Param("end_hour", "Working hours end", 1, 24, 17))
            .metric(new SignalInfo.Metric("deliveries_in_window", "deliveries", 1, 1000))
            .metric(new SignalInfo.Metric("deliveries_outside_hours", "deliveries", 0, 1000))
            .metric(new SignalInfo.Metric("deliveries", "deliveries", 1, 5000))
            .build();

    private record WorkerDay(String worker, LocalDate day) {}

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
        List<Reading> readings = new ArrayList<>();
        in.arrived().stream().collect(Collectors.groupingBy(d -> new WorkerDay(d.workerRef(), LocalDate.ofInstant(d.occurredAt(), in.zone()))))
                .forEach((key, items) -> {
                    items.sort(Comparator.comparing(Delivery::occurredAt));
                    Map<String, Measure> metrics = Map.of(
                            "deliveries", Measure.count(steps(items), Map.of()),
                            "deliveries_in_window", busiest(items, Duration.ofMinutes(in.number("window_minutes"))),
                            "deliveries_outside_hours", outside(items, in));
                    readings.add(Reading.builder().workerRef(key.worker()).areaPath(items.get(0).areaPath()).day(key.day()).metrics(metrics).build());
                });
        return readings;
    }

    private static List<Step> steps(List<Delivery> items) {
        return items.stream().map(d -> new Step(d.occurredAt(), d.areaPath())).toList();
    }

    /** The most deliveries within the window. Each step is the first time that many came together, and the area is that of the busiest window. */
    private static Measure busiest(List<Delivery> items, Duration window) {
        List<Instant> reached = new ArrayList<>();
        int bestStart = 0, bestEnd = 0, start = 0;
        for (int end = 0; end < items.size(); end++) {
            Instant at = items.get(end).occurredAt();
            while (Duration.between(items.get(start).occurredAt(), at).compareTo(window) >= 0) start++;
            if (end - start + 1 > reached.size()) {
                reached.add(at);
                bestStart = start;
                bestEnd = end;
            }
        }
        String area = items.get(bestEnd).areaPath();
        return Measure.count(reached.stream().map(at -> new Step(at, area)).toList(), Map.of("deliveries", reached.size(),
                "window_start", items.get(bestStart).occurredAt().toString(), "window_end", items.get(bestEnd).occurredAt().toString()));
    }

    /** Early and late records of one local day count together. */
    private static Measure outside(List<Delivery> items, SignalInput in) {
        int start = in.number("start_hour"), end = in.number("end_hour");
        List<Delivery> outside = items.stream().filter(d -> {
            int hour = d.occurredAt().atZone(in.zone()).getHour();
            return hour < start || hour >= end;
        }).toList();
        if (outside.isEmpty()) return Measure.of(0);
        return Measure.count(steps(outside), Map.of("outside_hours", outside.size(), "earliest", outside.get(0).occurredAt().toString(),
                "latest", outside.get(outside.size() - 1).occurredAt().toString(), "working_hours", "%02d:00 to %02d:00".formatted(start, end)));
    }
}
