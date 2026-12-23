package org.egov.fieldwatch.checks;

import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.config.TuningProperties;
import org.egov.fieldwatch.engine.CampaignDay;
import org.egov.fieldwatch.engine.CoverageSource;
import org.springframework.stereotype.Component;

/**
 * Finds areas where fewer children were visited than planned by now. A round takes round_days days, so after two of five
 * days 40% of the target is expected. Bednet teams finish one area and then go to the next, so there an area is judged only
 * when household_round_days have passed. Runs once, when phones have had time to sync. The flag is about an area, not a worker.
 */
@Component
public class CoverageGapCheck implements Check {
    private final CoverageSource source;
    private final CampaignDay day;
    private final FieldWatchProperties properties;
    private final Duration timeToSync;

    CoverageGapCheck(CoverageSource source, CampaignDay day, FieldWatchProperties properties, TuningProperties tuning) {
        this.source = source;
        this.day = day;
        this.properties = properties;
        this.timeToSync = tuning.coverage().timeToSync();
    }

    @Override
    public String name() {
        return "coverage_gap";
    }

    @Override
    public List<Finding> run(List<Delivery> deliveries, Rule rule, String campaign, ZoneId zone) {
        Instant dayEnd = properties.day().plusDays(1).atStartOfDay(zone).toInstant();
        if (day.now().isBefore(dayEnd.plus(timeToSync))) return List.of();
        return source.areas().stream().map(a -> check(a, rule, campaign, properties.day(), dayEnd)).filter(Objects::nonNull).toList();
    }

    /** Null when the area is on track. Whole percent, rounded down, so 20.9% still counts as 20%. */
    static Finding check(AreaCoverage area, Rule rule, String campaign, LocalDate day, Instant dayEnd) {
        int limit = rule.intParam("max_uncovered_pct"), roundDays = rule.intParam(area.households() ? "household_round_days" : "round_days");
        if (area.households() && area.roundDay() < roundDays) return null;
        // Both sides times round_days, to stay in whole numbers.
        long expected = (long) area.target() * Math.min(area.roundDay(), roundDays), visited = (long) area.visited() * roundDays;
        if (expected <= 0 || visited >= expected) return null;
        int uncovered = (int) (100 * (expected - visited) / expected);
        if (uncovered <= limit) return null;
        Map<String, Object> evidence = new LinkedHashMap<>();
        String counted = area.households() ? "households" : "children";
        evidence.put(counted + "_target", area.target());
        evidence.put(counted + "_expected", (int) (expected / roundDays));
        evidence.put(counted + "_visited", area.visited());
        evidence.put("round_day", area.roundDay());
        evidence.put("uncovered_pct", uncovered);
        return new Finding(rule, campaign, null, area.areaPath(), day, BigDecimal.valueOf(uncovered), BigDecimal.valueOf(limit),
                dayEnd, evidence);
    }
}
