package org.egov.fieldwatch.ai;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import org.egov.fieldwatch.checks.Rule;
import org.egov.fieldwatch.checks.WorkerPatternCheck;
import org.egov.fieldwatch.checks.WorkerPatternCheck.WorkerDay;
import org.egov.fieldwatch.checks.WorkerPatterns.WorkerPattern;

/** Counts what a finished campaign shows, and lists the rule changes it would support. Plain counting: every number can be checked. */
public final class RuleOptions {
    enum Kind { NEW_RULE, CHANGE_LIMIT }

    /** What a limit would have done in the campaign it was learned from. */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Limit(int limit, Integer wouldFlag, Integer falseAlarmsAvoided, Integer confirmedKept) {}

    /** rule still has its old limit, or for a new rule the first of the limits. */
    record Option(Kind kind, Rule rule, String meaning, Integer limitNow, Integer typical, Integer highest, Integer confirmed,
                  Integer dismissed, Map<String, Long> dismissalReasons, List<Limit> limits) {}

    /** One flag of the campaign. confirmed is null while nobody has decided. */
    record PastFlag(String ruleId, String worker, LocalDate day, BigDecimal measured, Boolean confirmed, String reason) {}

    public record Duplicate(String rule, String coveredBy) {}

    record Result(List<Option> options, List<Duplicate> duplicates) {}

    /** The limit of each check that can be moved. A flag is raised above it. */
    static final Map<String, String> LIMIT_OF = Map.of("delivery_rate", "max_events", "outside_hours", "max_events", "one_spot", "max_homes",
            "age_change", "max_changes", "load_mismatch", "max_unaccounted_pct", "warehouse_count", "max_difference_pct",
            "late_sync", "max_wait_hours", "coverage_gap", "max_uncovered_pct", WorkerPatternCheck.NAME, "limit");

    /** Values above the gap are at least this many times those below it. */
    private static final double MIN_GAP = 1.25;
    /** What more than this share of worker days do is normal, not unusual. */
    private static final int MAX_UNUSUAL_PCT = 20;

    private RuleOptions() {}

    static Result find(CampaignCounts counts, List<PastFlag> flags, List<Rule> rules, LearningProperties settings) {
        List<Option> options = new ArrayList<>();
        List<Duplicate> duplicates = new ArrayList<>();
        if (counts.workerDays() >= settings.minWorkerDays()) newRules(counts, flags, rules, settings, options, duplicates);
        for (Rule rule : rules) {
            if (rule.enabled() && LIMIT_OF.containsKey(rule.check())) {
                Option option = higherLimit(rule, flags.stream().filter(f -> f.ruleId().equals(rule.id())).toList(), settings);
                if (option != null) options.add(option);
            }
        }
        return new Result(options, duplicates);
    }

    private static void newRules(CampaignCounts counts, List<PastFlag> flags, List<Rule> rules, LearningProperties settings,
                                 List<Option> options, List<Duplicate> duplicates) {
        // Title of a rule, and the worker days it already flags or would flag.
        Map<String, Set<WorkerDay>> covered = new LinkedHashMap<>();
        for (Rule rule : rules) {
            Set<WorkerDay> already = new HashSet<>(counts.foundBy(rule));
            flags.stream().filter(f -> f.ruleId().equals(rule.id()) && f.worker() != null).forEach(f -> already.add(new WorkerDay(f.worker(), f.day())));
            covered.put(rule.title(), already);
        }
        for (Map.Entry<WorkerPattern, Map<WorkerDay, Integer>> entry : counts.measured().entrySet()) {
            WorkerPattern pattern = entry.getKey();
            String title = pattern.draft().title();
            if (rules.stream().anyMatch(r -> r.id().equals(pattern.draft().id()))) continue; // it is a rule already
            Map<WorkerDay, Integer> measured = entry.getValue();
            int[] sorted = measured.values().stream().mapToInt(Integer::intValue).sorted().toArray();
            int typical = sorted[sorted.length / 2];
            List<Limit> limits = new ArrayList<>();
            Set<WorkerDay> widest = Set.of();
            String coveredBy = null;
            for (int cut : gaps(sorted, typical)) {
                Set<WorkerDay> found = measured.entrySet().stream().filter(e -> e.getValue() > cut).map(Map.Entry::getKey).collect(Collectors.toSet());
                String same = coveredBy(found, covered, settings.duplicatePct());
                if (same != null) {
                    coveredBy = same;
                } else if (found.size() * 100 <= settings.maxFlaggedPct() * sorted.length) {
                    limits.add(new Limit(cut, found.size(), null, null));
                    if (found.size() > widest.size()) widest = found;
                }
            }
            if (limits.isEmpty()) {
                if (coveredBy != null) duplicates.add(new Duplicate(title, coveredBy));
                continue;
            }
            covered.put(title, widest);
            options.add(new Option(Kind.NEW_RULE, pattern.rule("medium", limits.get(0).limit(), settings.minDeliveries()), pattern.meaning(),
                    null, typical, sorted[sorted.length - 1], null, null, null, limits));
        }
    }

    /** Up to three limits in the widest gaps between normal and unusual values, lowest first. No gap means that all days look alike. */
    private static List<Integer> gaps(int[] sorted, int typical) {
        record Gap(int cut, double width) {}
        List<Gap> gaps = new ArrayList<>();
        for (int i = sorted.length * (100 - MAX_UNUSUAL_PCT) / 100; i < sorted.length; i++) {
            int below = sorted[i - 1], above = sorted[i], cut = (below + above) / 2;
            if (cut > 0 && above >= below * MIN_GAP && above > below + 1 && cut >= typical * MIN_GAP) gaps.add(new Gap(cut, (above + 1.0) / (below + 1.0)));
        }
        return gaps.stream().sorted(Comparator.comparingDouble(Gap::width).reversed()).limit(3).map(Gap::cut).sorted().toList();
    }

    private static String coveredBy(Set<WorkerDay> found, Map<String, Set<WorkerDay>> covered, int percent) {
        return covered.entrySet().stream()
                .filter(e -> found.stream().filter(e.getValue()::contains).count() * 100 >= (long) percent * found.size())
                .map(Map.Entry::getKey).findFirst().orElse(null);
    }

    /** A higher limit is offered only when it avoids false alarms and loses no confirmed flag. */
    private static Option higherLimit(Rule rule, List<PastFlag> flags, LearningProperties settings) {
        int now = rule.intParam(LIMIT_OF.get(rule.check()));
        List<PastFlag> confirmed = flags.stream().filter(f -> Boolean.TRUE.equals(f.confirmed())).toList();
        List<PastFlag> dismissed = flags.stream().filter(f -> Boolean.FALSE.equals(f.confirmed())).toList();
        if (dismissed.size() < settings.minDismissed()) return null;
        List<Limit> limits = dismissed.stream().map(f -> f.measured().setScale(0, RoundingMode.CEILING).intValue()).distinct().sorted()
                .filter(limit -> limit > now && confirmed.stream().allMatch(f -> f.measured().compareTo(BigDecimal.valueOf(limit)) > 0))
                .map(limit -> new Limit(limit, null, (int) dismissed.stream()
                        .filter(f -> f.measured().compareTo(BigDecimal.valueOf(limit)) <= 0).count(), confirmed.size())).toList();
        if (limits.isEmpty()) return null;
        Map<String, Long> reasons = dismissed.stream().filter(f -> f.reason() != null)
                .collect(Collectors.groupingBy(PastFlag::reason, Collectors.counting()));
        return new Option(Kind.CHANGE_LIMIT, rule, rule.title(), now, null, null, confirmed.size(), dismissed.size(), reasons,
                limits.subList(Math.max(0, limits.size() - 3), limits.size()));
    }

    static Rule with(Rule rule, int version, String severity, int limit) {
        Map<String, Object> params = new LinkedHashMap<>(rule.params());
        params.put(LIMIT_OF.get(rule.check()), limit);
        return new Rule(rule.id(), version, rule.check(), rule.title(), severity, params, rule.explanation(), rule.innocentReason(), true);
    }
}
