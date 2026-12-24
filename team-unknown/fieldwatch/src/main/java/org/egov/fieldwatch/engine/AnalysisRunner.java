package org.egov.fieldwatch.engine;

import jakarta.annotation.PreDestroy;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Supplier;
import java.util.stream.Stream;
import lombok.extern.slf4j.Slf4j;
import org.egov.fieldwatch.auth.DemoSupervisors;
import org.egov.fieldwatch.checks.Delivery;
import org.egov.fieldwatch.checks.Finding;
import org.egov.fieldwatch.checks.Rule;
import org.egov.fieldwatch.checks.RuleBook;
import org.egov.fieldwatch.checks.RunContext;
import org.egov.fieldwatch.config.AnalysisProperties;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.config.TuningProperties;
import org.egov.fieldwatch.store.AnalysisStore;
import org.egov.fieldwatch.store.AnalysisStore.Analysis;
import org.egov.fieldwatch.store.AnalysisStore.Problem;
import org.egov.fieldwatch.store.AnalysisStore.RuleResult;
import org.egov.fieldwatch.store.AnalysisStore.RuleStatus;
import org.egov.fieldwatch.store.AnalysisStore.Scope;
import org.egov.fieldwatch.store.AnalysisStore.Status;
import org.egov.fieldwatch.store.CaseStore;
import org.egov.fieldwatch.store.DemoTeam;
import org.egov.fieldwatch.store.FindingStore;
import org.egov.fieldwatch.store.FindingStore.Saved;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.core.NestedExceptionUtils;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Runs the rules when a campaign manager asks for it, in place of EngineRunner. Reads from HCM only what came in since the last completed
 * analysis, and the whole day of the workers it is from. The bookmark moves only when every rule ran, so a failed read loses nothing.
 */
@Slf4j
@Component
@ConditionalOnProperty(name = "fieldwatch.analysis.on-demand", havingValue = "true")
public class AnalysisRunner implements EngineState {
    /** A failed read is repeated after the rest that the shared database gets. */
    private static final int ATTEMPTS = 3;
    private static final Problem AWAY = new Problem("NOT_READY", "HCM's database did not answer, so nothing was checked. Try again in a minute.");
    private static final Problem SOME = new Problem("RULES_FAILED",
            "Some rules could not read their data from HCM. Their flags may be missing. The next analysis reads the same time again.");
    private static final Problem RESTARTED = new Problem("INTERRUPTED", "The engine was restarted during this analysis. Start it again.");

    private final FieldWatchProperties properties;
    private final AnalysisProperties settings;
    private final HcmDatabase hcm;
    private final DeliverySource source;
    private final NewData newData;
    private final CampaignDay day;
    private final StateRules stateRules;
    private final RuleBook rules;
    private final FindingStore findings;
    private final CaseStore cases;
    private final DemoSupervisors demo;
    private final DemoTeam team;
    private final AnalysisStore store;
    private final Duration pause;
    private final PerDay<List<Delivery>> deliveries;
    private final ExecutorService worker = Executors.newSingleThreadExecutor(r -> new Thread(r, "analysis"));
    private final AtomicBoolean waiting = new AtomicBoolean();
    private volatile boolean prepared;
    private volatile Instant nextTry = Instant.MIN;
    private volatile String state = "not_configured";

    AnalysisRunner(FieldWatchProperties properties, AnalysisProperties settings, HcmDatabase hcm, DeliverySource source, NewData newData, CampaignDay day,
                   StateRules stateRules, RuleBook rules, FindingStore findings, CaseStore cases, DemoSupervisors demo, DemoTeam team, AnalysisStore store,
                   TuningProperties tuning) {
        this.properties = properties;
        this.settings = settings;
        this.hcm = hcm;
        this.source = source;
        this.newData = newData;
        this.day = day;
        this.stateRules = stateRules;
        this.rules = rules;
        this.findings = findings;
        this.cases = cases;
        this.demo = demo;
        this.team = team;
        this.store = store;
        this.pause = tuning.engine().retryAfterFailure();
        this.deliveries = new PerDay<>(hcm);
        if (properties.hasSource()) day.onDemand(null);
    }

    @Override
    public String state() {
        return state;
    }

    /** False until the engine knows the campaign's areas, and what it had read before a restart. */
    public boolean isReady() {
        return prepared;
    }

    /** The first and the last time an analysis may look at. */
    public Instant earliest() {
        return day.startOf(firstDay());
    }

    public LocalDate firstDay() {
        return properties.day().minusDays(settings.daysBack());
    }

    public Instant latest() {
        return CampaignDay.notAhead(day.startOf(properties.day()).plus(day.replayLength()));
    }

    /**
     * Empty when one is running.
     *
     * @param until null: up to now
     */
    public Optional<Analysis> start(Scope scope, LocalDate fromDay, Instant until, String user) {
        Analysis last = scope == Scope.ALL ? null : store.lastCompleted().orElse(null);
        LocalDate first = last != null ? last.fromDay() : fromDay != null ? fromDay : properties.day();
        Instant from = last != null ? last.dataUntil() : day.startOf(first), now = day.now();
        Instant asked = until != null ? until : now.isAfter(latest()) ? latest() : now;
        Optional<Analysis> created = store.create(scope, first, from, asked.isBefore(from) ? from : asked, user);
        created.ifPresent(a -> worker.execute(this::work));
        return created;
    }

    /** Gets ready after the start, and runs an analysis that a click could not start because our own database was away for a moment. */
    @Scheduled(fixedDelayString = "${fieldwatch.run-every-ms}")
    void look() {
        if (!properties.hasSource() || Instant.now().isBefore(nextTry) || !waiting.compareAndSet(false, true)) return;
        worker.execute(() -> {
            waiting.set(false);
            work();
        });
    }

    private void work() {
        try {
            if (!prepared) prepare();
            for (Optional<Analysis> next = store.open(); next.isPresent(); next = store.open()) run(next.get());
        } catch (RuntimeException e) {
            state = "failed";
            nextTry = Instant.now().plus(pause);
            log.error("Analyses on demand are not possible yet, will retry: {}", cause(e));
        }
    }

    /** Before the first click: who may sign in. After a restart also the campaign day, as far as it had been read. No rule runs. */
    private void prepare() {
        state = "loading";
        store.failInterrupted(RESTARTED);
        stateRules.refresh();
        List<String> areas = hcm.areas().values().stream().filter(HcmDatabase::isWholePath).toList();
        demo.seed(areas, areas);
        Optional<Analysis> last = store.lastRead();
        if (last.isPresent()) {
            Instant until = last.get().dataUntil(), event = findings.lastEvent();
            day.onDemand(event == null || event.isBefore(until) ? until : event);
            NewData.Found all = newData.since(null, day.startOf(properties.day()), until, settings.overlap(), 0);
            hcm.during(all.window(), () -> day.analysed(rowsOf(properties.day()), until));
        }
        prepared = true;
        state = last.isPresent() ? "ready" : "not_analysed";
        log.info("Ready for analyses on demand");
    }

    private void run(Analysis job) {
        Map<String, RuleResult> results = new LinkedHashMap<>();
        try {
            stateRules.refresh();
            List<Rule> active = rules.enabled();
            active.forEach(r -> results.put(r.id(), new RuleResult(r.id(), r.title(), RuleStatus.PENDING, 0, 0)));
            Instant bookmark = job.scope() == Scope.ALL ? null : store.lastCompleted().map(Analysis::dataUntil).orElse(null);
            List<LocalDate> days = days(job, bookmark);
            store.started(job.id(), days.size(), List.copyOf(results.values()));
            NewData.Found found = tried(() -> newData.since(bookmark, job.dataFrom(), job.dataUntil(), settings.overlap(),
                    store.lastCompleted().map(Analysis::tailRecords).orElse(0L)));
            store.found(job.id(), found.records(), found.workers(), found.tail());
            log.info("Analysis {} has {} new records of {} workers, up to {}", job.id(), found.records(), found.workers(), job.dataUntil());
            day.analysing(job.dataUntil());
            hcm.during(found.window(), () -> {
                for (int i = 0; i < days.size(); i++) checkDay(job, days.get(i), i, active, results);
            });
            int grouped = cases.group(day.now());
            if (grouped > 0) log.info("Put {} flags into cases", grouped);
            boolean allRan = results.values().stream().noneMatch(r -> r.status() == RuleStatus.FAILED);
            store.finished(job.id(), allRan ? Status.COMPLETED : Status.PARTIAL, allRan ? null : SOME);
            state = "ready";
        } catch (RuntimeException e) {
            log.error("Analysis {} failed: {}", job.id(), cause(e));
            store.finished(job.id(), Status.FAILED, AWAY);
        }
    }

    /** The current day, and the days before it from the first one asked for, as long as records of that day may still be new. */
    private List<LocalDate> days(Analysis job, Instant bookmark) {
        return job.fromDay().datesUntil(properties.day().plusDays(1)).filter(d -> d.equals(properties.day())
                || day.startOf(d).isBefore(job.dataUntil()) && (bookmark == null || bookmark.isBefore(day.startOf(d).plus(day.replayLength())))).toList();
    }

    private void checkDay(Analysis job, LocalDate date, int place, List<Rule> active, Map<String, RuleResult> results) {
        hcm.about(date, () -> {
            Instant last = day.startOf(date).plus(day.replayLength()), time = job.dataUntil().isAfter(last) ? last : job.dataUntil();
            List<Delivery> rows = tried(() -> rowsOf(date));
            if (date.equals(properties.day())) day.analysed(rows, job.dataUntil());
            RunContext context = day.context(rows, date, time);
            List<Rule> open = active;
            for (int attempt = 1; !open.isEmpty(); attempt++) {
                List<Rule> waited = new ArrayList<>(), failed = new ArrayList<>();
                for (Rule rule : open) {
                    try {
                        check(job, rule, context, results);
                    } catch (HcmDatabase.RestingException e) {
                        waited.add(rule); // not this rule's fault, so it goes before the one that failed
                    } catch (RuntimeException e) {
                        failed.add(rule);
                        log.warn("{} failed: {}", rule.id(), cause(e));
                    }
                    if (attempt == ATTEMPTS && (waited.contains(rule) || failed.contains(rule))) {
                        results.computeIfPresent(rule.id(), (id, r) -> new RuleResult(id, r.title(), RuleStatus.FAILED, r.flagsRaised(), r.flagsUpdated()));
                    }
                    store.progress(job.id(), place, List.copyOf(results.values()));
                }
                open = attempt == ATTEMPTS ? List.of() : Stream.concat(waited.stream(), failed.stream()).toList();
                if (!open.isEmpty()) rest();
            }
            store.progress(job.id(), place + 1, List.copyOf(results.values()));
        });
    }

    private void check(Analysis job, Rule rule, RunContext context, Map<String, RuleResult> results) {
        boolean canJudge = rules.canJudge(rule, context);
        int raised = 0, updated = 0;
        for (Finding f : canJudge ? team.only(rules.run(rule, context)) : List.<Finding>of()) {
            Saved saved = findings.save(f, day.now(), job.id());
            if (saved == Saved.NEW) raised++;
            if (saved == Saved.UPDATED) updated++;
        }
        RuleResult before = results.get(rule.id());
        RuleStatus status = before.status() == RuleStatus.FAILED ? RuleStatus.FAILED : canJudge ? RuleStatus.DONE : RuleStatus.WAITS_FOR_DAY_END;
        results.put(rule.id(), new RuleResult(rule.id(), before.title(), status, before.flagsRaised() + raised, before.flagsUpdated() + updated));
        log.info("{} on {}: {}, {} new and {} updated flags", rule.id(), context.day(), status, raised, updated);
    }

    private List<Delivery> rowsOf(LocalDate date) {
        return deliveries.get(() -> source.loadDay(date), (before, read) -> hcm.window().join(before, read, Delivery::workerRef));
    }

    private <T> T tried(Supplier<T> read) {
        for (int attempt = 1; ; attempt++) {
            try {
                return read.get();
            } catch (RuntimeException e) {
                if (attempt == ATTEMPTS) throw e;
                log.warn("A read from HCM failed, will retry: {}", cause(e));
                rest();
            }
        }
    }

    private void rest() {
        try {
            hcm.awaitRest();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("The engine is stopping", e);
        }
    }

    private static String cause(Exception e) {
        return NestedExceptionUtils.getMostSpecificCause(e).getMessage();
    }

    @PreDestroy
    void stop() {
        worker.shutdownNow();
    }
}
