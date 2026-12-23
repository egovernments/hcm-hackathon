package org.egov.fieldwatch.checks.signals;

import java.time.Duration;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import org.egov.fieldwatch.checks.Delivery;
import org.egov.fieldwatch.checks.Measure;
import org.egov.fieldwatch.checks.Measure.Step;
import org.egov.fieldwatch.checks.Reading;
import org.egov.fieldwatch.checks.Signal;
import org.egov.fieldwatch.checks.SignalInfo;
import org.egov.fieldwatch.checks.SignalInput;
import org.egov.fieldwatch.checks.Subject;
import org.egov.fieldwatch.engine.AgeChangeSource;
import org.egov.fieldwatch.engine.AgeChangeSource.AgeChange;
import org.springframework.stereotype.Component;

/**
 * Children whose age a worker changed just before giving them the medicine. The app offers only the medicine for the age it has, so
 * a changed age makes it offer another one, for example because the right one ran out. Measured as the records arrive.
 */
@Component
@RequiredArgsConstructor
public class AgeChanges implements Signal {
    private static final SignalInfo INFO = SignalInfo.builder().code("age_changes").subject(Subject.WORKER)
            .description("Children whose age was changed just before their dose, so that the app offers another medicine")
            .param(new SignalInfo.Param("minutes_before", "Longest time from the change to the dose, in minutes", 1, 120, 10))
            .param(new SignalInfo.Param("tolerance_months", "Months an age may differ from an earlier round", 0, 12, 1))
            .metric(new SignalInfo.Metric("children_changed", "children", 0, 500))
            .build();

    private final AgeChangeSource source;

    @Override
    public SignalInfo info() {
        return INFO;
    }

    @Override
    public List<Reading> read(SignalInput in) {
        return readings(source.changes(in.number("minutes_before"), in.number("tolerance_months")), in);
    }

    static List<Reading> readings(List<AgeChange> changes, SignalInput in) {
        Map<String, Long> deliveries = in.arrived().stream().collect(Collectors.groupingBy(Delivery::workerRef, Collectors.counting()));
        List<Reading> readings = new ArrayList<>();
        changes.stream().filter(c -> !c.arrivedAt().isAfter(in.now())).collect(Collectors.groupingBy(AgeChange::workerRef)).forEach((worker, changed) -> {
            List<AgeChange> inOrder = changed.stream().sorted(Comparator.comparing(AgeChange::givenAt)).toList();
            int younger = (int) changed.stream().filter(AgeChange::younger).count();
            List<Long> seconds = changed.stream().map(c -> Duration.between(c.changedAt(), c.givenAt()).toSeconds()).sorted().toList();
            Map<String, Object> evidence = new HashMap<>();
            evidence.put("changed_to_younger", younger);
            evidence.put("changed_to_older", changed.size() - younger);
            evidence.put("usual_seconds_from_change_to_dose", seconds.get((seconds.size() - 1) / 2));
            evidence.put("deliveries_today", deliveries.getOrDefault(worker, 0L));
            evidence.put("first_at", inOrder.get(0).changedAt().toString());
            List<Step> steps = inOrder.stream().map(c -> new Step(c.givenAt(), c.areaPath())).toList();
            readings.add(Reading.builder().workerRef(worker).day(in.day()).metrics(Map.of("children_changed", Measure.count(steps, evidence))).build());
        });
        return readings;
    }
}
