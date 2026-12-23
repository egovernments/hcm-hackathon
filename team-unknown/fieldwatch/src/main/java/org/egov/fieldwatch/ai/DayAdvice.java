package org.egov.fieldwatch.ai;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.function.UnaryOperator;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.egov.fieldwatch.ai.DayAdviceStore.Draft;
import org.egov.fieldwatch.ai.DayAdviceStore.RuleDay;
import org.egov.fieldwatch.ai.MaskedDay.ComparedWith;
import org.egov.fieldwatch.ai.MaskedDay.Kind;
import org.egov.fieldwatch.ai.MaskedDay.Signal;
import org.egov.fieldwatch.ai.UsualDays.Usual;
import org.egov.fieldwatch.checks.Delivery;
import org.egov.fieldwatch.checks.Rule;
import org.egov.fieldwatch.checks.RunContext;
import org.egov.fieldwatch.checks.WorkerPatterns;
import org.egov.fieldwatch.checks.WorkerPatterns.WorkerDay;
import org.egov.fieldwatch.checks.WorkerPatterns.WorkerPattern;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.config.JsonText;
import org.egov.fieldwatch.engine.CampaignDay;
import org.egov.fieldwatch.engine.CampaignHistory;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.egov.fieldwatch.config.Limits;
import org.springframework.stereotype.Component;

/**
 * Advice for supervisors at the start of a campaign day. The engine counts the day before and compares it with what was normal in the last
 * campaign, the AI agent finds what stands out and words it, and the engine checks every text. Without the agent, or when a text does not
 * pass, the engine uses its own words. Advice raises no flag and changes nothing.
 */
@Component
public class DayAdvice {
    private static final Logger log = LoggerFactory.getLogger(DayAdvice.class);
    private static final Pattern LABEL = Pattern.compile("\\b[AS]\\d+\\b|" + RuleLearning.FIELD_NAME);

    @JsonIgnoreProperties(ignoreUnknown = true)
    record Advice(String area, List<String> signals, String title, String message, String step) {
        /** The AI knows the area only by a made-up label. Its own label becomes "this area"; any other label is refused later. */
        Advice named() {
            if (area == null || !area.matches("A\\d+")) return this;
            UnaryOperator<String> clean = text -> text == null ? null : text.replaceAll("\\b([Aa]rea )?" + area + "\\b", "this area");
            return new Advice(area, signals, clean.apply(title), clean.apply(message), clean.apply(step));
        }
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    record Answer(List<Advice> advice) {}

    /** What the engine counted, before masking. The rule or pattern gives the words. */
    private record Counted(Kind kind, String title, String measures, String innocentReason, Usual usual, int typicalHere, int workersAbove, int workers,
                           RuleDay rule, long confirmedBefore, long dismissedBefore) {
        /** Clearly above normal. One worker in twenty is above the usual high on a normal day, so a few are not enough. */
        boolean standsOut() {
            if (kind == Kind.RULE) return rule.flagged() > 0;
            Limits.Advice limits = Limits.current().advice();
            return limits.wellAbove(typicalHere, usual.middle())
                    || workersAbove >= limits.minWorkersAbove() && workersAbove * 100L >= (long) workers * limits.workersAbovePct();
        }

        /** Too much to leave out, even when the AI says nothing about it. The AI is told, so this must not give away a count under 5. */
        boolean isStrong() {
            int smallest = Limits.current().ai().smallestCount();
            if (kind == Kind.RULE) return rule.flagged() >= smallest;
            return standsOut() && (workersAbove >= smallest || Limits.current().advice().wellAbove(typicalHere, usual.middle()));
        }

        /** To put the most useful advice first. */
        int weight() {
            Limits.Advice limits = Limits.current().advice();
            if (kind == Kind.PATTERN) return standsOut() ? 100 * workersAbove / workers + limits.patternWeight() : 0;
            int severity = switch (rule.severity()) {
                case "high" -> limits.highWeight();
                case "medium" -> limits.mediumWeight();
                default -> limits.lowWeight();
            };
            return severity + Math.min(limits.maxFlagsWeight(), rule.flagged());
        }

        Signal masked(String ref) {
            return kind == Kind.PATTERN
                    ? new Signal(ref, isStrong(), kind, title, measures, innocentReason, typicalHere,
                            usual.middle(), usual.high(), MaskedBrief.count(workersAbove), null, null, null, null)
                    : new Signal(ref, isStrong(), kind, title, null, innocentReason, null, null, null, null, MaskedBrief.count(rule.flagged()), MaskedBrief.count(rule.stillOpen()),
                            MaskedBrief.count((int) confirmedBefore), MaskedBrief.count((int) dismissedBefore));
        }
    }

    private record AreaDay(String path, int workers, List<Counted> signals) {
        int weight() {
            return signals.stream().mapToInt(Counted::weight).max().orElse(0);
        }
    }

    private final AgentClient agent;
    private final AgentProperties settings;
    private final LearningProperties learning;
    private final FieldWatchProperties properties;
    private final DayAdviceStore store;
    private final UsualDays usualDays;
    private final FlagOrder decisions;
    private final WorkerPatterns patterns;
    private final CampaignDay day;
    private final CampaignHistory history;
    private final ObjectMapper mapper;

    DayAdvice(AgentClient agent, AgentProperties settings, LearningProperties learning, FieldWatchProperties properties, DayAdviceStore store,
              UsualDays usualDays, FlagOrder decisions, WorkerPatterns patterns, CampaignDay day, CampaignHistory history, ObjectMapper mapper) {
        this.agent = agent;
        this.settings = settings;
        this.learning = learning;
        this.properties = properties;
        this.store = store;
        this.usualDays = usualDays;
        this.decisions = decisions;
        this.patterns = patterns;
        this.day = day;
        this.history = history;
        this.mapper = mapper;
    }

    /** Makes the advice for the loaded day once. A read of HCM's database that fails is tried again at the next round. */
    void prepare() {
        LocalDate today = properties.day();
        if (today == null || !day.isLoaded() || store.isMade(today)) return;
        Instant morning = today.atTime(settings.adviceAt()).atZone(properties.timezone()).toInstant();
        if (day.now().isBefore(morning)) return;
        LocalDate from = null;
        List<Delivery> deliveries = List.of();
        for (LocalDate date : history.before(Limits.current().advice().lookBackDays())) {
            // Only what the server had that morning. Late records must not give an advantage that a supervisor would not have.
            deliveries = history.load(date).stream().filter(d -> !d.arrivedAt().isAfter(morning)).toList();
            if (!deliveries.isEmpty()) {
                from = date;
                break;
            }
        }
        if (from == null) {
            store.save(today, null, null, null, null, List.of());
            return;
        }
        Map<String, Usual> last = usualDays.lastCampaign();
        ComparedWith with = last.isEmpty() ? ComparedWith.OTHER_AREAS : ComparedWith.LAST_CAMPAIGN;
        List<AreaDay> areas = count(from, deliveries, last);
        write(today, from, with, areas);
    }

    private void write(LocalDate today, LocalDate from, ComparedWith with, List<AreaDay> areas) {
        List<Draft> drafts = new ArrayList<>();
        List<String> sent = new ArrayList<>();
        String problem = null;
        // Small areas are never sent, so the engine words those itself.
        List<AreaDay> large = areas.stream().filter(a -> a.workers() >= Limits.current().ai().smallestCount()).toList();
        Set<AreaDay> own = new LinkedHashSet<>(areas);
        int perCall = Limits.current().advice().areasPerCall();
        for (int i = 0; agent.isOn() && i < large.size(); i += perCall) {
            List<AreaDay> some = large.subList(i, Math.min(i + perCall, large.size()));
            try {
                Set<AreaDay> answered = ask(with, some, sent, drafts);
                own.removeAll(answered);
            } catch (InsightModel.Unavailable e) {
                problem = e.getMessage() + ". The engine wrote the advice by counting alone.";
                log.warn("Day advice without the AI: {}", e.getMessage());
                break; // it was tried several times already
            }
        }
        own.forEach(a -> drafts.addAll(standard(a)));
        // The areas with most to look at first, whoever wrote the advice.
        List<String> order = areas.stream().map(AreaDay::path).toList();
        drafts.sort(Comparator.comparingInt(d -> order.indexOf(d.areaPath())));
        store.save(today, from, with, sent.isEmpty() ? null : String.join("\n", sent), problem, drafts);
        log.info("Made {} pieces of advice for {} areas", drafts.size(), areas.size());
    }

    /** Areas in which something stands out, the most important first. */
    private List<AreaDay> count(LocalDate from, List<Delivery> deliveries, Map<String, Usual> last) {
        Map<WorkerDay, List<Delivery>> days = WorkerPatterns.days(deliveries, properties.timezone(), patterns.minDeliveries());
        days.keySet().removeIf(d -> !d.day().equals(from));
        RunContext context = WorkerPatterns.wholeDay(deliveries, properties.campaign(), from, properties.timezone());
        Map<WorkerPattern, Map<WorkerDay, Integer>> measured = new LinkedHashMap<>();
        Map<WorkerPattern, Usual> usual = new LinkedHashMap<>();
        for (WorkerPattern p : patterns.all()) {
            Map<WorkerDay, Integer> values = patterns.measure(p, context, days.keySet());
            Usual normal = last.isEmpty() && values.size() >= learning.minWorkerDays() ? Usual.of(values.values()) : last.get(p.draft().id());
            if (normal == null) continue; // nothing to compare with
            measured.put(p, values);
            usual.put(p, normal);
        }
        List<MaskedFlags.Decided> decided = decisions.decided();
        Map<String, Rule> rules = decisions.rulesById();
        List<RuleDay> flags = store.flags(from);
        List<AreaDay> areas = new ArrayList<>();
        for (String path : store.areas()) {
            // A worker who worked in several areas counts where the last record of the day was made.
            Set<WorkerDay> here = days.entrySet().stream().filter(e -> e.getValue().get(e.getValue().size() - 1).areaPath().startsWith(path))
                    .map(Map.Entry::getKey).collect(Collectors.toSet());
            List<Counted> signals = new ArrayList<>();
            measured.forEach((p, values) -> {
                List<Integer> mine = here.stream().map(values::get).filter(Objects::nonNull).toList();
                if (mine.isEmpty()) return;
                Usual normal = usual.get(p);
                int typical = Usual.of(mine).middle();
                int above = (int) mine.stream().filter(v -> v > normal.high()).count();
                if (typical <= normal.middle() && above == 0) return; // nothing to see, so nothing to read
                signals.add(new Counted(Kind.PATTERN, p.draft().title(), p.meaning(), p.draft().innocentReason(), normal, typical, above, mine.size(), null, 0, 0));
            });
            flags.stream().filter(f -> f.areaPath().startsWith(path)).collect(Collectors.groupingBy(RuleDay::ruleId, TreeMap::new, Collectors.toList()))
                    .forEach((id, some) -> {
                        Rule rule = rules.get(id);
                        if (rule == null) return;
                        RuleDay all = new RuleDay(id, path, some.get(0).severity(), some.stream().mapToInt(RuleDay::flagged).sum(),
                                some.stream().mapToInt(RuleDay::stillOpen).sum());
                        signals.add(new Counted(Kind.RULE, rule.title(), null, rule.innocentReason(), null, 0, 0, here.size(), all,
                                decided.stream().filter(d -> d.rule().equals(id) && d.confirmed()).count(),
                                decided.stream().filter(d -> d.rule().equals(id) && !d.confirmed()).count()));
                    });
            if (signals.stream().anyMatch(Counted::standsOut)) areas.add(new AreaDay(path, here.size(), signals));
        }
        return areas.stream().sorted(Comparator.comparingInt(AreaDay::weight).reversed().thenComparing(AreaDay::path)).limit(settings.adviceAreas()).toList();
    }

    /** Returns the areas the AI has dealt with: it wrote usable advice, or found nothing to say and the engine saw nothing strong either. */
    private Set<AreaDay> ask(ComparedWith with, List<AreaDay> areas, List<String> sent, List<Draft> drafts) {
        Map<String, AreaDay> byRef = new LinkedHashMap<>();
        Map<String, Counted> signals = new LinkedHashMap<>();
        List<MaskedDay.Area> masked = new ArrayList<>();
        for (AreaDay area : areas) {
            String ref = "A" + (byRef.size() + 1);
            byRef.put(ref, area);
            List<Signal> lines = new ArrayList<>();
            for (Counted c : area.signals()) {
                String s = "S" + (signals.size() + 1);
                signals.put(s, c);
                lines.add(c.masked(s));
            }
            masked.add(new MaskedDay.Area(ref, MaskedDay.rounded(area.workers()), lines));
        }
        String body = JsonText.of(mapper, new MaskedDay(with, masked));
        sent.add(body);
        Answer answer = agent.ask("/fieldwatch-agent/advice/v1/_create", body, Answer.class);
        if (answer.advice() == null) throw new InsightModel.Unavailable("The AI agent's answer was empty", null);
        Set<AreaDay> dropped = new HashSet<>();
        Map<AreaDay, Integer> kept = new LinkedHashMap<>();
        for (Advice raw : answer.advice()) {
            Advice a = raw == null ? null : raw.named();
            AreaDay area = a == null ? null : byRef.get(a.area());
            if (area == null || kept.getOrDefault(area, 0) >= Limits.current().advice().perArea()) continue;
            MaskedDay.Area given = masked.stream().filter(m -> m.ref().equals(a.area())).findFirst().orElseThrow();
            String problem = problem(a, given, signals);
            if (problem == null) {
                kept.merge(area, 1, Integer::sum);
                drafts.add(new Draft(area.path(), a.title().strip(), a.message().strip(), a.step().strip(), "AI"));
            } else {
                dropped.add(area);
                log.warn("A piece of advice was dropped: {}", problem);
            }
        }
        return areas.stream().filter(a -> kept.containsKey(a) || !dropped.contains(a) && a.signals().stream().noneMatch(Counted::isStrong)).collect(Collectors.toSet());
    }

    /** Null when the advice is fine. The text itself is never logged. */
    private String problem(Advice a, MaskedDay.Area area, Map<String, Counted> signals) {
        if (a.title() == null || a.title().isBlank() || a.message() == null || a.message().isBlank() || a.step() == null || a.step().isBlank()) return "a text is empty";
        Limits.Advice limits = Limits.current().advice();
        if (a.title().length() > limits.maxTitle() || a.message().length() > limits.maxMessage() || a.step().length() > limits.maxStep()) {
            return "a text is too long";
        }
        List<Signal> about = area.signals().stream().filter(s -> a.signals() != null && a.signals().contains(s.ref())).toList();
        if (about.isEmpty() || about.size() != new HashSet<>(a.signals()).size()) return "it names no signal of its area, or an unknown one";
        if (about.stream().noneMatch(s -> signals.get(s.ref()).standsOut())) return "nothing it names stands out";
        String all = String.join("\n", a.title(), a.message(), a.step());
        if (LABEL.matcher(all).find()) return "a label is in the text";
        if (InsightChecker.UNFAIR.matcher(all).find() || RuleLearning.PROMISE.matcher(all).find()) return "the wording is not fair";
        Set<BigDecimal> known = new TreeSet<>(InsightChecker.numbers(JsonText.of(mapper, about).replaceAll("[\\[\\]{}:,\"%]", " ")));
        known.add(BigDecimal.valueOf(area.workers()));
        return known.containsAll(InsightChecker.numbers(all)) ? null : "a number is not in the data";
    }

    private static List<Draft> standard(AreaDay area) {
        Set<String> titles = new HashSet<>();
        return area.signals().stream().filter(Counted::standsOut)
                .sorted(Comparator.comparing(Counted::isStrong).thenComparingInt(Counted::weight).reversed())
                .filter(c -> titles.add(c.title())) // a pattern that became a rule counts once
                .limit(Limits.current().advice().perArea())
                .map(c -> c.kind() == Kind.RULE
                        ? new Draft(area.path(), c.title(), "This raised %d %s on the last working day, and nobody has started on %d of them. Possible innocent reason: %s"
                                .formatted(c.rule().flagged(), c.rule().flagged() == 1 ? "flag" : "flags", c.rule().stillOpen(), c.innocentReason()),
                                c.rule().stillOpen() > 0 ? "Start with the flags that are still open." : "Ask the team whether it is solved.", "STANDARD")
                        : new Draft(area.path(), c.title(), ("The middle value here was %d and the usual one is %d (%s). "
                                + "%d of %d workers were above %d. Possible innocent reason: %s")
                                .formatted(c.typicalHere(), c.usual().middle(), c.measures(), c.workersAbove(), c.workers(), c.usual().high(), c.innocentReason()),
                                "Ask the team how the day went before they start.", "STANDARD")).toList();
    }
}
