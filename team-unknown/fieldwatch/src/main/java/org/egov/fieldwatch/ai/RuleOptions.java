package org.egov.fieldwatch.ai;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.Collection;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;
import java.util.stream.Collectors;
import org.egov.fieldwatch.checks.AreaLimit;
import org.egov.fieldwatch.checks.Condition;
import org.egov.fieldwatch.checks.Rule;
import org.egov.fieldwatch.checks.Subject;
import org.egov.fieldwatch.checks.WorkerPatterns.WorkerDay;
import org.egov.fieldwatch.checks.WorkerPatterns.WorkerPattern;
import org.egov.fieldwatch.config.Limits;

/** Counts what a finished campaign shows, and lists the rule changes it would support. Plain counting: every number can be checked. */
public final class RuleOptions {
    enum Kind { NEW_RULE, CHANGE_LIMIT }

    /**
     * What a limit would have done in the campaign it was learned from.
     *
     * @param allAreas true when it keeps every confirmed flag in the whole state. False: only some areas may use it. Null for a new rule
     */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Limit(int limit, Integer wouldFlag, Integer falseAlarmsAvoided, Integer confirmedKept, Boolean allAreas) {
        public Limit(int limit, Integer wouldFlag, Integer falseAlarmsAvoided, Integer confirmedKept) {
            this(limit, wouldFlag, falseAlarmsAvoided, confirmedKept, null);
        }
    }

    /** What one limit would have done in one area. usable: the area may have it as its own limit. */
    public record AreaOption(int limit, int falseAlarmsAvoided, int confirmedKept, boolean usable) {}

    /**
     * The decisions about a rule's flags in one area. Counts only: the supervisors are counted, never named.
     *
     * @param enough  enough answers from enough supervisors for an own limit, and the rule may have one
     * @param options what each offered limit would have done here
     */
    public record AreaFacts(String area, int confirmed, int dismissed, int unclear, int supervisors, boolean enough, List<AreaOption> options) {}

    /** Why a manager can trust a changed limit: who decided about how many flags, and the same for each area. */
    public record Evidence(int confirmed, int dismissed, int unclear, int supervisors, List<AreaFacts> areas) {}

    /**
     * rule still has its old limit, or for a new rule the first of the limits.
     *
     * @param condition which condition of the rule changes, counted from 0
     */
    record Option(Kind kind, Rule rule, int condition, String meaning, Integer limitNow, Integer typical, Integer highest, Integer confirmed,
                  Integer dismissed, Map<String, Long> dismissalReasons, List<Limit> limits, Evidence evidence) {
        Option(Kind kind, Rule rule, String meaning, Integer limitNow, Integer typical, Integer highest, Integer confirmed,
               Integer dismissed, Map<String, Long> dismissalReasons, List<Limit> limits) {
            this(kind, rule, 0, meaning, limitNow, typical, highest, confirmed, dismissed, dismissalReasons, limits, null);
        }

        Option withLimits(List<Limit> kept) {
            return new Option(kind, rule, condition, meaning, limitNow, typical, highest, confirmed, dismissed, dismissalReasons, kept, evidence);
        }

        /** The limit a manager sees first: the widest that suits every area, else the widest of all. */
        Limit suggested() {
            return limits.stream().filter(l -> !Boolean.FALSE.equals(l.allAreas())).reduce((a, b) -> b).orElse(limits.get(limits.size() - 1));
        }
    }

    /**
     * One flag of the campaign. confirmed is null while nobody has decided.
     *
     * @param decidedBy who confirmed or dismissed it. Only counted
     * @param values    what each condition compared, by metric. Empty for flags raised before it was kept
     */
    record PastFlag(String ruleId, String worker, LocalDate day, BigDecimal measured, Boolean confirmed, String reason, String area,
                    String decidedBy, Map<String, BigDecimal> values) {
        PastFlag(String ruleId, String worker, LocalDate day, BigDecimal measured, Boolean confirmed, String reason) {
            this(ruleId, worker, day, measured, confirmed, reason, null, null, Map.of());
        }
    }

    public record Duplicate(String rule, String coveredBy) {}

    record Result(List<Option> options, List<Duplicate> duplicates) {}

    /** Values above the gap are at least this many times those below it. */
    /** What more than this share of worker days do is normal, not unusual. */

    private RuleOptions() {}

    /**
     * @param rules the rules that run now
     * @param taken ids that a rule has already, also a paused one
     */
    static Result find(CampaignCounts counts, List<PastFlag> flags, List<Rule> rules, Set<String> taken, LearningProperties settings) {
        List<Option> options = new ArrayList<>();
        List<Duplicate> duplicates = new ArrayList<>();
        if (counts.workerDays() >= settings.minWorkerDays()) newRules(counts, flags, rules, taken, settings, options, duplicates);
        for (Rule rule : rules) {
            Option option = widerLimit(rule, flags.stream().filter(f -> f.ruleId().equals(rule.id())).toList(), settings);
            if (option != null) options.add(option);
        }
        return new Result(options, duplicates);
    }

    private static void newRules(CampaignCounts counts, List<PastFlag> flags, List<Rule> rules, Set<String> taken, LearningProperties settings,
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
            if (taken.contains(pattern.draft().id())) continue; // it is a rule already, maybe a paused one
            Map<WorkerDay, Integer> measured = entry.getValue();
            if (measured.isEmpty()) continue;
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
            options.add(new Option(Kind.NEW_RULE, pattern.rule("medium", limits.get(0).limit()), pattern.meaning(),
                    null, typical, sorted[sorted.length - 1], null, null, null, limits));
        }
    }

    /** Up to three limits in the widest gaps between normal and unusual values, lowest first. No gap means that all days look alike. */
    private static List<Integer> gaps(int[] sorted, int typical) {
        record Gap(int cut, double width) {}
        List<Gap> gaps = new ArrayList<>();
        double gap = Limits.current().ai().learningMinGap();
        for (int i = sorted.length * (100 - Limits.current().ai().learningMaxUnusualPct()) / 100; i < sorted.length; i++) {
            int below = sorted[i - 1], above = sorted[i], cut = (below + above) / 2;
            if (cut > 0 && above >= below * gap && above > below + 1 && cut >= typical * gap) gaps.add(new Gap(cut, (above + 1.0) / (below + 1.0)));
        }
        return gaps.stream().sorted(Comparator.comparingDouble(Gap::width).reversed()).limit(3).map(Gap::cut).sorted().toList();
    }

    private static String coveredBy(Set<WorkerDay> found, Map<String, Set<WorkerDay>> covered, int percent) {
        return covered.entrySet().stream()
                .filter(e -> found.stream().filter(e.getValue()::contains).count() * 100 >= (long) percent * found.size())
                .map(Map.Entry::getKey).findFirst().orElse(null);
    }

    /**
     * The one limit of the rule whose change avoids the most false alarms, so that a campaign changes one thing of a rule and its effect
     * can be seen. A limit is offered for the whole state when it loses no confirmed flag anywhere, and for some areas only when it loses
     * none there and those areas have enough answers from enough supervisors.
     */
    private static Option widerLimit(Rule rule, List<PastFlag> flags, LearningProperties settings) {
        Option best = null;
        for (int i = 0; i < rule.when().size(); i++) {
            Option option = widerLimit(rule, i, flags, settings);
            if (option != null && (best == null || avoided(option) > avoided(best))) best = option;
        }
        return best;
    }

    private static int avoided(Option o) {
        Integer n = o.suggested().falseAlarmsAvoided();
        return n == null ? 0 : n;
    }

    private static Option widerLimit(Rule rule, int index, List<PastFlag> all, LearningProperties settings) {
        Condition c = rule.when().get(index);
        if (!canMove(c)) return null;
        List<PastFlag> flags = all.stream().filter(f -> applies(c, f)).toList();
        List<PastFlag> confirmed = flags.stream().filter(f -> Boolean.TRUE.equals(f.confirmed())).toList();
        List<PastFlag> dismissed = flags.stream().filter(f -> Boolean.FALSE.equals(f.confirmed()) && value(rule, index, f) != null).toList();
        // Without the number of a confirmed flag nobody can tell whether a wider limit would lose it.
        if (dismissed.size() < settings.minDismissed() || confirmed.stream().anyMatch(f -> value(rule, index, f) == null)) return null;
        BigDecimal now = c.limit();
        List<Integer> candidates = dismissed.stream().map(f -> cut(c.op(), value(rule, index, f))).distinct()
                .filter(l -> wider(c.op(), BigDecimal.valueOf(l), now) && l >= (c.op() == Condition.Op.LT ? 1 : 0))
                .sorted(c.op().upwards() ? Comparator.naturalOrder() : Comparator.reverseOrder()).toList();
        if (candidates.isEmpty()) return null;
        boolean exempt = settings.areaExemptRules().contains(rule.id());
        Map<String, List<PastFlag>> byArea = flags.stream().filter(f -> f.confirmed() != null && f.area() != null)
                .collect(Collectors.groupingBy(f -> area(f.area(), settings.areaLevel()), TreeMap::new, Collectors.toList()));
        List<Limit> limits = new ArrayList<>();
        for (int limit : candidates) {
            Condition wider = new Condition(c.metric(), c.op(), BigDecimal.valueOf(limit), c.subject());
            boolean allAreas = confirmed.stream().allMatch(f -> holds(wider, value(rule, index, f)));
            boolean someArea = !exempt && withinCap(c.op(), limit, now, settings.areaMaxFactor()) && byArea.values().stream()
                    .anyMatch(fs -> enough(fs, settings) && fs.stream().filter(f -> f.confirmed()).allMatch(f -> holds(wider, value(rule, index, f))));
            if (!allAreas && !someArea) continue;
            limits.add(new Limit(limit, null, (int) dismissed.stream().filter(f -> !holds(wider, value(rule, index, f))).count(),
                    (int) confirmed.stream().filter(f -> holds(wider, value(rule, index, f))).count(), allAreas));
        }
        if (limits.isEmpty()) return null;
        List<Limit> shown = new ArrayList<>(limits.subList(Math.max(0, limits.size() - 3), limits.size()));
        // The widest limit for the whole state is always among them, so the manager can choose it.
        limits.stream().filter(Limit::allAreas).reduce((a, b) -> b).filter(l -> !shown.contains(l)).ifPresent(l -> shown.set(0, l));
        shown.sort(Comparator.comparingInt(l -> c.op().upwards() ? l.limit() : -l.limit()));
        Map<String, Long> reasons = dismissed.stream().filter(f -> f.reason() != null)
                .collect(Collectors.groupingBy(PastFlag::reason, Collectors.counting()));
        Evidence evidence = new Evidence(confirmed.size(), dismissed.size(), unclear(dismissed, settings), supervisors(flags),
                byArea.entrySet().stream().map(e -> areaFacts(e.getKey(), e.getValue(), rule, index, shown, now, exempt, settings)).toList());
        return new Option(Kind.CHANGE_LIMIT, rule, index, rule.title(), now.intValue(), null, null, confirmed.size(), dismissed.size(), reasons,
                shown, evidence);
    }

    private static AreaFacts areaFacts(String area, List<PastFlag> flags, Rule rule, int index, List<Limit> limits, BigDecimal now, boolean exempt,
                                       LearningProperties settings) {
        Condition c = rule.when().get(index);
        List<PastFlag> confirmed = flags.stream().filter(PastFlag::confirmed).toList();
        List<PastFlag> dismissed = flags.stream().filter(f -> !f.confirmed() && value(rule, index, f) != null).toList();
        boolean enough = !exempt && enough(flags, settings);
        List<AreaOption> options = limits.stream().map(l -> {
            Condition wider = new Condition(c.metric(), c.op(), BigDecimal.valueOf(l.limit()), c.subject());
            int kept = (int) confirmed.stream().filter(f -> holds(wider, value(rule, index, f))).count();
            return new AreaOption(l.limit(), (int) dismissed.stream().filter(f -> !holds(wider, value(rule, index, f))).count(), kept,
                    enough && kept == confirmed.size() && withinCap(c.op(), l.limit(), now, settings.areaMaxFactor()));
        }).toList();
        return new AreaFacts(area, confirmed.size(), (int) flags.stream().filter(f -> !f.confirmed()).count(),
                unclear(flags.stream().filter(f -> !f.confirmed()).toList(), settings), supervisors(flags), enough, options);
    }

    private static boolean enough(List<PastFlag> flags, LearningProperties settings) {
        return flags.size() >= settings.areaMinAnswers() && supervisors(flags) >= settings.areaMinSupervisors();
    }

    private static int supervisors(Collection<PastFlag> flags) {
        return (int) flags.stream().map(PastFlag::decidedBy).filter(Objects::nonNull).distinct().count();
    }

    /** Dismissed without a reason, or with one that says nothing about the limit. */
    private static int unclear(List<PastFlag> dismissed, LearningProperties settings) {
        return (int) dismissed.stream().filter(f -> f.reason() == null || settings.unclearReasons().contains(f.reason())).count();
    }

    /** The area a flag counts for: its path cut to the first levels. 0 or less: the whole path. */
    static String area(String path, int levels) {
        if (levels <= 0) return path;
        String[] parts = path.split("/");
        if (parts.length <= levels) return path;
        return String.join("/", Arrays.copyOf(parts, levels)) + "/";
    }

    /** A condition for workers or for areas only counts the flags about those. */
    private static boolean applies(Condition c, PastFlag f) {
        return c.subject() == null || c.subject() == (f.worker() == null ? Subject.AREA : Subject.WORKER);
    }

    /** What the condition compared for this flag. The first condition that applies gave the flag its measured value. */
    static BigDecimal value(Rule rule, int index, PastFlag f) {
        Condition c = rule.when().get(index);
        BigDecimal kept = f.values() == null ? null : f.values().get(c.metric());
        if (kept != null) return kept;
        Condition first = rule.when().stream().filter(w -> applies(w, f)).findFirst().orElse(null);
        return first == c ? f.measured() : null;
    }

    private static boolean holds(Condition c, BigDecimal value) {
        return c.op().test(value, c.limit());
    }

    /** The nearest whole limit that no longer flags this value. */
    private static int cut(Condition.Op op, BigDecimal value) {
        return switch (op) {
            case GT -> value.setScale(0, RoundingMode.CEILING).intValue();
            case GTE -> value.setScale(0, RoundingMode.FLOOR).intValue() + 1;
            case LT -> value.setScale(0, RoundingMode.FLOOR).intValue();
            case LTE -> value.setScale(0, RoundingMode.CEILING).intValue() - 1;
        };
    }

    /** Flags fewer cases than the limit now. */
    private static boolean wider(Condition.Op op, BigDecimal limit, BigDecimal now) {
        return op.upwards() ? limit.compareTo(now) > 0 : limit.compareTo(now) < 0;
    }

    /** An area's own limit stays within this factor of the state's. */
    private static boolean withinCap(Condition.Op op, int limit, BigDecimal now, double factor) {
        double n = now.doubleValue();
        return op.upwards() ? limit <= n * factor : limit >= n / factor;
    }

    /** A limit that flags every case, such as more than 0 repeats, means that every case matters, so it stays. */
    private static boolean canMove(Condition c) {
        if (c == null || c.limit() == null || c.op() == null) return false;
        return switch (c.op()) {
            case GT -> c.limit().signum() > 0;
            case GTE -> c.limit().compareTo(BigDecimal.ONE) > 0;
            case LT, LTE -> true;
        };
    }

    /** The rule with another limit for the condition, in the whole state. */
    static Rule with(Rule rule, String severity, int condition, int limit) {
        List<Condition> when = new ArrayList<>(rule.when());
        Condition c = when.get(condition);
        when.set(condition, new Condition(c.metric(), c.op(), BigDecimal.valueOf(limit), c.subject()));
        return rule.toBuilder().severity(severity).when(when).enabled(true).build();
    }

    /** Without the area limits of the condition that are not wider than the state's limit now: they have nothing left to do. */
    static Rule withoutNarrowAreaLimits(Rule rule, int condition) {
        Condition c = rule.when().get(condition);
        return rule.toBuilder().areaLimits(rule.areaLimits().stream()
                .filter(a -> a.condition() != condition || wider(c.op(), a.limit(), c.limit())).toList()).build();
    }

    static Rule with(Rule rule, String severity, int limit) {
        return with(rule, severity, 0, limit);
    }

    /**
     * The rule with another limit for the condition, in the given areas only. An area that had its own limit for it gets the new one.
     *
     * @param spotCheckEvery see {@link AreaLimit}
     */
    static Rule inAreas(Rule rule, int condition, int limit, Collection<String> areas, int spotCheckEvery, String campaign) {
        List<AreaLimit> own = new ArrayList<>(rule.areaLimits().stream()
                .filter(a -> a.condition() != condition || !areas.contains(a.area())).toList());
        areas.stream().sorted().forEach(a -> own.add(new AreaLimit(a, condition, BigDecimal.valueOf(limit), spotCheckEvery, campaign)));
        return rule.toBuilder().areaLimits(own).enabled(true).build();
    }
}
