package org.egov.fieldwatch.ai;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.TreeSet;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.egov.fieldwatch.ai.RuleOptions.Kind;
import org.egov.fieldwatch.ai.RuleOptions.Option;
import org.egov.fieldwatch.ai.RuleSuggestions.Draft;
import org.egov.fieldwatch.ai.RuleSuggestions.Outcome;
import org.egov.fieldwatch.ai.RuleSuggestions.Run;
import org.egov.fieldwatch.ai.RuleSuggestions.Suggestion;
import org.egov.fieldwatch.api.RuleService;
import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.checks.Delivery;
import org.egov.fieldwatch.checks.Rule;
import org.egov.fieldwatch.checks.RuleBook;
import org.egov.fieldwatch.checks.RuleValidator;
import org.egov.fieldwatch.checks.RuleVersion;
import org.egov.fieldwatch.checks.WorkerPatterns;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.config.JsonText;
import org.egov.fieldwatch.config.Limits;
import org.egov.fieldwatch.engine.CampaignDay;
import org.egov.fieldwatch.engine.CampaignHistory;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.NestedExceptionUtils;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * The end-of-campaign analysis. A campaign manager starts it, it runs in the background, and it suggests rules for the next
 * campaign. The engine counts and offers options, the AI (if there is one) picks and explains from a masked brief, and the
 * manager decides. It adds a rule or raises a limit that caused false alarms. It never removes a rule. An accepted rule is saved
 * as a draft of this campaign. Every campaign starts with the default rules: what an earlier campaign of the same state and kind
 * accepted is offered to it as a suggestion, with the counts it was learned from, and never switched on by itself.
 */
@Component
public class RuleLearning {
    private static final Logger log = LoggerFactory.getLogger(RuleLearning.class);
    /** A name from the data, such as usual_high. People should not have to read those. */
    static final Pattern FIELD_NAME = Pattern.compile("[A-Za-z]+_\\w+");
    /** One past campaign cannot promise anything about the next. */
    static final Pattern PROMISE = Pattern.compile("without (miss|los|risk)\\w*|no (added |extra )?risk|guarantee\\w*|ensur\\w*|never miss|safe(ly)?\\b",
            Pattern.CASE_INSENSITIVE);

    private final LearningProperties settings;
    private final FieldWatchProperties properties;
    private final LearningModel model;
    private final RuleSuggestions store;
    private final RuleMemory memory;
    private final RuleBook book;
    private final WorkerPatterns patterns;
    private final RuleService rules;
    private final RuleValidator validator;
    private final CampaignDay day;
    private final CampaignHistory history;
    private final ObjectMapper mapper;
    private final UsualDays usualDays;
    // Its own thread: the checks and alerts must never wait for an analysis.
    private final AtomicBoolean checkedAtStart = new AtomicBoolean();
    private final AtomicBoolean offeredAtStart = new AtomicBoolean();
    private final ExecutorService worker = Executors.newSingleThreadExecutor(r -> new Thread(r, "rule-learning"));

    RuleLearning(LearningProperties settings, FieldWatchProperties properties, LearningModel model, RuleSuggestions store, RuleMemory memory,
                 RuleBook book, WorkerPatterns patterns, RuleService rules, RuleValidator validator, CampaignDay day, CampaignHistory history,
                 UsualDays usualDays, ObjectMapper mapper) {
        this.settings = settings;
        this.properties = properties;
        this.model = model;
        this.store = store;
        this.memory = memory;
        this.book = book;
        this.patterns = patterns;
        this.rules = rules;
        this.validator = validator;
        this.day = day;
        this.history = history;
        this.mapper = mapper;
        this.usualDays = usualDays;
    }

    @PostConstruct
    void start() {
        store.failUnfinished(Instant.now());
    }

    @PreDestroy
    void stop() {
        worker.shutdownNow();
    }

    /** Once the campaign day has loaded, and so HCM's database answers: offers what earlier campaigns of this state and kind accepted. */
    @Scheduled(fixedDelayString = "${fieldwatch.run-every-ms}")
    void offerAtStart() {
        if (offeredAtStart.get() || !day.isLoaded() || memory.campaignTypeIfKnown().isEmpty()) return;
        if (offeredAtStart.compareAndSet(false, true)) offerEarlier();
    }

    /**
     * Offers each rule's newest decision of an earlier campaign of this state and kind, when it was accepted. A rule that this campaign has
     * a suggestion for already is left alone: what this campaign's own data says comes first. Nothing is switched on.
     */
    public void offerEarlier() {
        Map<String, RuleMemory.Learned> newest = new LinkedHashMap<>();
        memory.fromOtherCampaignsOfThisKind().forEach(m -> newest.putIfAbsent(m.rule().id() + "#" + m.condition(), m));
        Set<String> offered = new HashSet<>();
        int added = 0;
        for (RuleMemory.Learned m : newest.values()) {
            if (!m.accepted() || offered.contains(m.rule().id())) continue;
            Optional<RuleSuggestions.Offer> offer = offer(m);
            if (offer.isPresent()) {
                offered.add(m.rule().id());
                if (store.offer(offer.get(), Instant.now())) added++;
            }
        }
        if (added > 0) log.info("{} rules that earlier campaigns of this kind accepted are offered to this campaign", added);
    }

    /** Empty when it no longer fits: the rule measures something else now, the limit is in use already, or it would not be a valid rule. */
    private Optional<RuleSuggestions.Offer> offer(RuleMemory.Learned m) {
        Rule learned = m.rule();
        Rule current = rules.search(Set.of(learned.id()), Set.of(), false).stream().map(RuleVersion::rule).findFirst().orElse(null);
        List<RuleOptions.Limit> options = m.options() == null || m.options().stream().noneMatch(l -> l.limit() == m.limitValue())
                ? List.of(new RuleOptions.Limit(m.limitValue(), null, null, null)) : m.options();
        String reason = earlierReason(m);
        if (current == null) {
            return validator.problems(learned).isEmpty() ? Optional.of(new RuleSuggestions.Offer(m, Kind.NEW_RULE.name(), learned, null, options, reason))
                    : Optional.empty();
        }
        int c = m.condition();
        if (c >= current.when().size() || c >= learned.when().size() || !current.when().get(c).metric().equals(learned.when().get(c).metric())
                || current.when().get(c).op() != learned.when().get(c).op()) return Optional.empty();
        int now = current.when().get(c).limit().intValue();
        if (now == m.limitValue()) return Optional.empty();
        Rule offered = RuleOptions.with(current, current.severity(), c, m.limitValue());
        if (!validator.problems(offered).isEmpty()) return Optional.empty();
        return Optional.of(new RuleSuggestions.Offer(m, Kind.CHANGE_LIMIT.name(), offered, now, options, reason));
    }

    static String earlierReason(RuleMemory.Learned m) {
        String where = m.inAreas() == null || m.inAreas().isEmpty() ? "" : m.inAreas().size() == 1 ? " in 1 area" : " in " + m.inAreas().size() + " areas";
        String type = m.campaignType() == null || m.campaignType().isEmpty() ? "" : " " + m.campaignType();
        String why = m.reason() == null || m.reason().isBlank() ? "" : " " + m.reason().strip();
        return "A limit of %d was accepted%s after the earlier%s campaign %s of this state. Nothing changes here until you accept it.%s"
                .formatted(m.limitValue(), where, type, m.learnedFrom(), why);
    }

    /** Who started an analysis by itself. */
    static final String SYSTEM = "fieldwatch-engine";

    public static boolean mayDecide(Viewer viewer) {
        return viewer.assignments().stream().anyMatch(a -> a.level() >= Limits.current().ai().decideFromLevel());
    }

    /** Whether the AI agent is connected. */
    public boolean hasAgent() {
        return model.isOn();
    }

    public boolean isReady() {
        return day.isLoaded();
    }

    public String campaign() {
        return properties.campaign();
    }

    /** This campaign's kind, such as MR-DN. Empty when unknown. */
    public String campaignType() {
        return memory.campaignType();
    }

    /** This campaign's own suggestions. */
    public List<Suggestion> suggestions() {
        return store.all();
    }

    /** What earlier campaigns of this state decided. */
    public List<RuleMemory.Learned> memory() {
        return memory.fromOtherCampaigns();
    }

    public Optional<Run> lastRun() {
        return store.lastRun();
    }

    /** Starts an analysis in the background and returns at once. False when one is already running. */
    public boolean start(Viewer viewer) {
        Optional<Long> run = store.start(viewer.userId(), Instant.now());
        run.ifPresent(id -> worker.execute(() -> analyse(id)));
        return run.isPresent();
    }

    /** With FIELDWATCH_LEARNING_RUN_AT_START: once the day has loaded, or the last day of a replay, starts the analysis if this campaign has never had one. */
    @Scheduled(fixedDelayString = "${fieldwatch.run-every-ms}")
    void startAtStart() {
        if (!settings.runAtStart() || !day.isLoaded() || day.hasNext() || !checkedAtStart.compareAndSet(false, true)) return;
        if (store.lastRun().isPresent()) {
            log.info("This campaign was analysed before, so the engine does not start the analysis by itself");
            return;
        }
        store.start(SYSTEM, Instant.now()).ifPresent(id -> {
            log.info("The engine started the end-of-campaign analysis by itself");
            worker.execute(() -> analyse(id));
        });
    }

    private void analyse(long run) {
        try {
            store.finish(run, learn(run), Instant.now());
            // An earlier campaign's suggestion that nobody decided is offered again, unless this campaign's own data had one for that rule.
            offerEarlier();
        } catch (RuntimeException e) {
            // Only the kind of error: its text could hold data.
            log.error("The end-of-campaign analysis failed: {}", NestedExceptionUtils.getMostSpecificCause(e).getClass().getSimpleName());
            store.fail(run, "The analysis stopped because of an error. Nothing was changed", Instant.now());
        }
    }

    private Outcome learn(long run) {
        List<String> problems = new ArrayList<>();
        List<Rule> active = book.enabled();
        CampaignCounts counts = count(run, active, problems);
        // So that the next campaign can compare its first days with this one.
        if (counts.workerDays() >= settings.minWorkerDays()) usualDays.save(counts.measured(), Instant.now());
        RuleOptions.Result found = RuleOptions.find(counts, store.flags(), active,
                rules.search(Set.of(), Set.of(), false).stream().map(v -> v.rule().id()).collect(Collectors.toSet()), settings);
        List<Option> options = undecided(found.options());
        List<Draft> drafts = null;
        String brief = null;
        if (model.isOn() && !options.isEmpty()) {
            Map<String, Option> byRef = new LinkedHashMap<>();
            options.forEach(o -> byRef.put("C" + (byRef.size() + 1), o));
            MaskedBrief masked = MaskedBrief.of(counts.workerDays(), byRef);
            brief = JsonText.of(mapper, masked);
            try {
                drafts = picked(model.pick(brief), byRef, masked);
            } catch (InsightModel.Unavailable e) {
                problems.add(e.getMessage() + ". The engine suggested by counting alone.");
                log.warn("Learning without the AI: {}", e.getMessage());
            }
        }
        String source = drafts == null ? "STANDARD" : "AI";
        if (drafts == null) drafts = new ArrayList<>();
        // The AI may choose and explain, but not hide what the engine counted. The manager sees what it left out as well.
        Set<String> picked = drafts.stream().map(d -> d.rule().id()).collect(Collectors.toSet());
        options.stream().filter(o -> !picked.contains(o.rule().id())).map(o -> draft(o, o.suggested(), null, null))
                .forEach(drafts::add);
        return new Outcome(drafts, found.duplicates(), source, brief, problems.isEmpty() ? null : String.join(" ", problems));
    }

    /** The loaded day, then the days before it. When HCM's database stops answering, what was read so far is used. */
    private CampaignCounts count(long run, List<Rule> active, List<String> problems) {
        CampaignCounts counts = new CampaignCounts(patterns, book, active, properties.timezone());
        counts.add(day.arrivedBy(day.now()), properties.campaign(), day.day());
        int days = 1;
        store.counted(run, days, counts.workerDays());
        for (LocalDate date : history.before(settings.days() - 1)) {
            List<Delivery> deliveries;
            try {
                deliveries = history.load(date);
            } catch (RuntimeException e) {
                log.warn("An earlier campaign day could not be read: {}", NestedExceptionUtils.getMostSpecificCause(e).getClass().getSimpleName());
                problems.add("Not every campaign day could be read, so this looks at " + days + " of them.");
                break;
            }
            if (deliveries.isEmpty()) continue; // a rest day
            counts.add(deliveries, properties.campaign(), date);
            store.counted(run, ++days, counts.workerDays());
        }
        return counts;
    }

    /** What was decided for this campaign is not asked again, and a limit that any campaign rejected is not offered again. */
    private List<Option> undecided(List<Option> options) {
        Set<String> decided = store.all().stream().filter(s -> !s.status().equals("PENDING")).map(Suggestion::ruleId).collect(Collectors.toSet());
        List<RuleMemory.Learned> rejected = memory.fromOtherCampaignsOfThisKind().stream().filter(m -> !m.accepted()).toList();
        List<Option> left = new ArrayList<>();
        for (Option o : options) {
            if (decided.contains(o.rule().id())) continue;
            List<RuleOptions.Limit> limits = o.limits().stream()
                    .filter(l -> rejected.stream().noneMatch(m -> m.rule().id().equals(o.rule().id()) && m.condition() == o.condition()
                            && m.limitValue() == l.limit()))
                    .filter(l -> validator.problems(RuleOptions.with(o.rule(), o.rule().severity(), o.condition(), l.limit())).isEmpty()).toList();
            if (!limits.isEmpty()) left.add(o.withLimits(limits));
        }
        return left;
    }

    private List<Draft> picked(LearningModel.Picks picks, Map<String, Option> options, MaskedBrief brief) {
        Map<String, Option> open = new LinkedHashMap<>(options);
        List<Draft> drafts = new ArrayList<>();
        for (LearningModel.Pick p : picks.rules()) {
            Option option = p == null ? null : open.remove(p.ref()); // removed, so a second pick of the same option does nothing
            if (option == null) continue;
            // Only a limit from the brief was counted and explained to the AI, so no other is used.
            boolean offered = p.limit() != null && brief.options().stream().filter(o -> o.ref().equals(p.ref()))
                    .flatMap(o -> o.limits().stream()).anyMatch(l -> l.limit() == p.limit());
            RuleOptions.Limit limit = option.limits().stream().filter(l -> offered && l.limit() == p.limit()).findFirst().orElse(null);
            if (limit == null) {
                log.warn("A suggestion for {} was dropped: its limit was not one of the options", option.rule().id());
                continue;
            }
            drafts.add(draft(option, limit, p.severity(), fair(p, brief) ? p.reason().strip() : null));
        }
        return drafts;
    }

    private Draft draft(Option o, RuleOptions.Limit limit, String severity, String reason) {
        boolean isNew = o.kind() == Kind.NEW_RULE;
        // Only a new rule gets its severity here. Changing a limit changes nothing else.
        String level = isNew && severity != null && Set.of("high", "medium", "low").contains(severity) ? severity : o.rule().severity();
        return new Draft(o, RuleOptions.with(o.rule(), level, o.condition(), limit.limit()), limit.limit(), reason != null ? reason : standardReason(o, limit),
                reason != null ? "AI" : "STANDARD");
    }

    static String standardReason(Option o, RuleOptions.Limit limit) {
        return o.kind() == Kind.NEW_RULE
                ? "The usual value was %d and the highest was %d. A limit of %d would have raised %d %s.".formatted(o.typical(), o.highest(),
                        limit.limit(), limit.wouldFlag(), limit.wouldFlag() == 1 ? "flag" : "flags")
                : Boolean.FALSE.equals(limit.allAreas())
                ? "%d of the flags were false alarms. A limit of %d keeps every confirmed flag only in some areas, so it can be used there only.".formatted(
                        o.dismissed(), limit.limit())
                : "%d of the flags were false alarms. A limit of %d would have avoided %d of them and kept all %d confirmed flags.".formatted(
                        o.dismissed(), limit.limit(), limit.falseAlarmsAvoided(), limit.confirmedKept());
    }

    /** The AI's reason is shown only when it is short, blames nobody, promises nothing and uses no number we did not give. */
    private boolean fair(LearningModel.Pick pick, MaskedBrief brief) {
        String reason = pick.reason();
        if (reason == null || reason.isBlank() || reason.length() > Limits.current().ai().learningMaxReason() || InsightChecker.UNFAIR.matcher(reason).find()
                || PROMISE.matcher(reason).find() || FIELD_NAME.matcher(reason).find()) return false;
        MaskedBrief.Option given = brief.options().stream().filter(o -> o.ref().equals(pick.ref())).findFirst().orElseThrow();
        Set<BigDecimal> known = new TreeSet<>(InsightChecker.numbers(JsonText.of(mapper, given).replaceAll("[\\[\\]{}:,\"]", " ")));
        known.add(BigDecimal.valueOf(brief.workerDays()));
        return known.containsAll(InsightChecker.numbers(reason));
    }

    /**
     * False when it was decided before. The limit must be one of the options.
     *
     * @param areas where the limit is used. Empty: in every area, as the state's limit. Otherwise the rest of the state keeps its limit
     */
    public boolean decide(Suggestion s, boolean accept, int limit, List<String> areas, Viewer viewer, String note) {
        Rule rule;
        if (areas.isEmpty()) {
            rule = RuleOptions.withoutNarrowAreaLimits(RuleOptions.with(s.rule(), s.rule().severity(), s.condition(), limit), s.condition());
        } else {
            Rule before = RuleOptions.with(s.rule(), s.rule().severity(), s.condition(), s.limitNow());
            rule = RuleOptions.inAreas(before, s.condition(), limit, areas, settings.areaSpotCheckEvery(), properties.campaign());
        }
        return store.decide(s, accept, rule, limit, areas, viewer.userId(), Instant.now(), note);
    }

    /** What an area needs for a limit of its own, so the dashboard can say it. */
    public record AreaRules(int minAnswers, int minSupervisors, double maxFactor, int spotCheckEvery) {}

    public AreaRules areaRules() {
        return new AreaRules(settings.areaMinAnswers(), settings.areaMinSupervisors(), settings.areaMaxFactor(), settings.areaSpotCheckEvery());
    }

    /** Whether the rule may have another limit in some areas. */
    public boolean mayHaveAreaLimits(String ruleId) {
        return !settings.areaExemptRules().contains(ruleId);
    }
}
