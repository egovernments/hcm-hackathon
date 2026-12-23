package org.egov.fieldwatch.checks.signals;

import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import org.egov.fieldwatch.checks.AreaCoverage;
import org.egov.fieldwatch.checks.Measure;
import org.egov.fieldwatch.checks.Reading;
import org.egov.fieldwatch.checks.Signal;
import org.egov.fieldwatch.checks.SignalInfo;
import org.egov.fieldwatch.checks.SignalInput;
import org.egov.fieldwatch.checks.Subject;
import org.egov.fieldwatch.config.TuningProperties;
import org.egov.fieldwatch.engine.CoverageSource;
import org.springframework.stereotype.Component;

/**
 * How many of the children or households planned by now were not visited. A round takes round_days days, so after two of five
 * days 40% of the target is expected. Bednet teams finish one area and then go to the next, so there an area is judged only
 * when household_round_days have passed. Measured once, when phones have had time to sync.
 */
@Component
public class AreaCoverages implements Signal {
    private static final SignalInfo INFO = SignalInfo.builder().code("area_coverage").subject(Subject.AREA)
            .description("Children or households of an area that were expected by this day of the round and have no visit")
            .param(new SignalInfo.Param("round_days", "Days of a round", 1, 60, 5))
            .param(new SignalInfo.Param("household_round_days", "Days until every area of a bednet round is done", 1, 60, 10))
            .metric(new SignalInfo.Metric("uncovered_pct", "% of the expected visits", 0, 100))
            .build();

    private final CoverageSource source;
    private final Duration timeToSync;

    public AreaCoverages(CoverageSource source, TuningProperties tuning) {
        this.source = source;
        this.timeToSync = tuning.coverage().timeToSync();
    }

    @Override
    public SignalInfo info() {
        return INFO;
    }

    @Override
    public List<Reading> read(SignalInput in) {
        if (in.now().isBefore(in.dayEnd().plus(timeToSync))) return List.of();
        return source.areas().stream().map(area -> reading(area, in)).filter(Objects::nonNull).toList();
    }

    /** Null when the area is on track. Whole percent, rounded down, so 20.9% still counts as 20%. */
    static Reading reading(AreaCoverage area, SignalInput in) {
        int roundDays = in.number(area.households() ? "household_round_days" : "round_days");
        if (area.households() && area.roundDay() < roundDays) return null;
        // Both sides times round_days, to stay in whole numbers.
        long expected = (long) area.target() * Math.min(area.roundDay(), roundDays), visited = (long) area.visited() * roundDays;
        if (expected <= 0 || visited >= expected) return null;
        int uncovered = (int) (100 * (expected - visited) / expected);
        Map<String, Object> evidence = new LinkedHashMap<>();
        String counted = area.households() ? "households" : "children";
        evidence.put(counted + "_target", area.target());
        evidence.put(counted + "_expected", (int) (expected / roundDays));
        evidence.put(counted + "_visited", area.visited());
        evidence.put("round_day", area.roundDay());
        evidence.put("uncovered_pct", uncovered);
        return Reading.builder().areaPath(area.areaPath()).day(in.day()).at(in.dayEnd()).evidence(evidence)
                .metrics(Map.of("uncovered_pct", Measure.of(uncovered))).build();
    }
}
