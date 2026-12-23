package org.egov.hcm.report.core.insight;

import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import org.egov.hcm.report.core.insight.FigureReader.Row;

final class InsightRules {

    record Found(String boundaryCode, InsightRuleCode rule, double score, String text, Map<String, Object> figures) {
    }

    private InsightRules() {
    }

    static List<Row> latestCycle(List<Row> rows) {
        double latest = rows.stream().mapToDouble(r -> r.amount("cycle")).max().orElse(0);
        return rows.stream().filter(r -> r.amount("cycle") == latest).toList();
    }

    static double expectedPct(double threshold, LocalDate start, LocalDate end, LocalDate today, boolean oneCycle) {
        if (!oneCycle || start == null || end == null || !end.isAfter(start) || !today.isBefore(end)) {
            return threshold;
        }
        return Math.max(0, threshold * ChronoUnit.DAYS.between(start, today) / ChronoUnit.DAYS.between(start, end));
    }

    static List<Found> behind(List<Row> rows, double expected) {
        List<Found> found = new ArrayList<>();
        byParent(rows).forEach((parent, children) -> {
            List<Row> behind = children.stream().filter(r -> r.amount("target") > 0 && pct(r.amount("reached"), r.amount("target")) < expected)
                    .toList();
            if (behind.isEmpty()) {
                return;
            }
            Row worst = behind.stream().min((a, b) -> Double.compare(pct(a.amount("reached"), a.amount("target")),
                    pct(b.amount("reached"), b.amount("target")))).orElseThrow();
            double gap = round(expected - pct(worst.amount("reached"), worst.amount("target")));
            Map<String, Object> figures = new LinkedHashMap<>();
            figures.put("behindCount", behind.size());
            figures.put("areaCount", children.size());
            figures.put("expectedPct", round(expected));
            figures.put("worstBoundaryCode", worst.path().getLast());
            figures.put("worstGapPct", gap);
            found.add(new Found(parent, InsightRuleCode.BOUNDARIES_BEHIND_TARGET, gap, "%d of %d areas are behind the expected coverage of %s%%. The largest gap is %s points."
                    .formatted(behind.size(), children.size(), number(round(expected)), number(gap)), figures));
        });
        return found;
    }

    static List<Found> forecast(List<Row> rows, List<Row> recent, int days, LocalDate end, LocalDate today) {
        long left = end == null ? 0 : ChronoUnit.DAYS.between(today, end);
        if (left <= 0) {
            return List.of();
        }
        Map<String, List<Row>> lately = byParent(recent);
        List<Found> found = new ArrayList<>();
        byParent(rows).forEach((parent, children) -> {
            double target = children.stream().mapToDouble(r -> r.amount("target")).sum();
            double reached = children.stream().mapToDouble(r -> r.amount("reached")).sum();
            double daily = lately.getOrDefault(parent, List.of()).stream().mapToDouble(r -> r.amount("reached")).sum() / days;
            double forecast = target <= 0 ? 100 : round(pct(reached + daily * left, target));
            if (forecast >= 100) {
                return;
            }
            Map<String, Object> figures = new LinkedHashMap<>();
            figures.put("forecastPct", forecast);
            figures.put("coveragePct", round(pct(reached, target)));
            figures.put("dailyReached", round(daily));
            figures.put("daysLeft", left);
            found.add(new Found(parent, InsightRuleCode.FORECAST_TO_TARGET, 100 - forecast,
                    "At the rate of the last %d days, coverage reaches %s%% by the end of the campaign, in %d days. It is %s%% now."
                            .formatted(days, number(forecast), left, number(round(pct(reached, target)))), figures));
        });
        return found;
    }

    static List<Found> stock(List<Row> rows, long daysRun, int minDays) {
        List<Found> found = new ArrayList<>();
        byParent(rows).forEach((parent, balances) -> {
            long wrong = balances.stream().filter(r -> r.amount("in_hand") < 0).count();
            long low = balances.stream().filter(r -> r.amount("in_hand") >= 0 && r.amount("issued") > 0
                    && r.amount("in_hand") * daysRun < minDays * r.amount("issued")).count();
            if (wrong + low == 0) {
                return;
            }
            Map<String, Object> figures = new LinkedHashMap<>();
            figures.put("lowCount", low);
            figures.put("negativeCount", wrong);
            figures.put("balanceCount", balances.size());
            figures.put("minDays", minDays);
            found.add(new Found(parent, InsightRuleCode.STOCK_RISK, wrong + low,
                    "Of %d stock balances by area and product, %d last less than %d days at the usual rate and %d are below zero."
                            .formatted(balances.size(), low, minDays, wrong), figures));
        });
        return found;
    }

    private static Map<String, List<Row>> byParent(List<Row> rows) {
        return rows.stream().filter(r -> r.path().size() > 1 && !r.path().getLast().isBlank())
                .collect(Collectors.groupingBy(r -> r.path().get(r.path().size() - 2), LinkedHashMap::new, Collectors.toList()));
    }

    private static double pct(double part, double whole) {
        return 100 * part / whole;
    }

    private static double round(double value) {
        return Math.round(value * 10) / 10.0;
    }

    private static String number(double value) {
        return value == Math.rint(value) ? Long.toString((long) value) : Double.toString(value);
    }
}
