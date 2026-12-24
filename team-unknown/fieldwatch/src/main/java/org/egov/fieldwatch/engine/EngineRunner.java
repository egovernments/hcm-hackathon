package org.egov.fieldwatch.engine;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import lombok.extern.slf4j.Slf4j;
import org.egov.fieldwatch.auth.DemoSupervisors;
import org.egov.fieldwatch.checks.Delivery;
import org.egov.fieldwatch.checks.Finding;
import org.egov.fieldwatch.checks.Rule;
import org.egov.fieldwatch.checks.RuleBook;
import org.egov.fieldwatch.checks.RunContext;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.config.TuningProperties;
import org.egov.fieldwatch.store.CaseStore;
import org.egov.fieldwatch.store.DemoTeam;
import org.egov.fieldwatch.store.FindingStore;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.core.NestedExceptionUtils;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Loads the day once, then runs the rules each time there may be new records or a rule has changed. Then the next day of the replay, if there is one. */
@Slf4j
@Component
@ConditionalOnProperty(name = "fieldwatch.analysis.on-demand", havingValue = "false", matchIfMissing = true)
public class EngineRunner implements EngineState {
    private final FieldWatchProperties properties;
    private final DeliverySource source;
    private final HcmDatabase hcm;
    private final CampaignDay day;
    private final StateRules stateRules;
    private final RuleBook rules;
    private final FindingStore store;
    private final CaseStore cases;
    private final DemoSupervisors demo;
    private final DemoTeam team;
    /** Rest after a failed read, because all teams share that database. */
    Duration pause;
    /** A check that failed goes last in the next run, so one slow read cannot keep the others waiting. */
    private final Map<String, Instant> failedAt = new HashMap<>();
    private Instant nextLoad = Instant.MIN;
    private Instant lastRun;
    private List<Rule> lastRules;
    private volatile String state = "not_configured";

    EngineRunner(FieldWatchProperties properties, DeliverySource source, HcmDatabase hcm, CampaignDay day, StateRules stateRules, RuleBook rules,
                 FindingStore store, CaseStore cases, DemoSupervisors demo, DemoTeam team, TuningProperties tuning) {
        this.properties = properties;
        this.pause = tuning.engine().retryAfterFailure();
        this.source = source;
        this.hcm = hcm;
        this.day = day;
        this.stateRules = stateRules;
        this.rules = rules;
        this.store = store;
        this.cases = cases;
        this.demo = demo;
        this.team = team;
    }

    @Override
    public String state() {
        return state;
    }

    @Scheduled(fixedDelayString = "${fieldwatch.run-every-ms}")
    void tick() {
        if (!properties.hasSource() || !day.isLoaded() && Instant.now().isBefore(nextLoad)) return;
        try {
            if (!day.isLoaded()) {
                state = "loading";
                day.load(prepared(source.loadDay(), "FIELDWATCH_DAY"), store.lastEvent());
            }
            stateRules.refresh();
            Instant data = day.dataTime();
            List<Rule> active = rules.enabled();
            if (!data.equals(lastRun) || !active.equals(lastRules)) {
                runChecks(day.context(data), active);
                lastRun = data;
                lastRules = active;
            }
            RunContext late = day.late(data);
            if (late != null) { // such as a phone that sent the visits of yesterday only today
                hcm.about(late.day(), () -> runChecks(late, active));
                day.lateIsDone();
            }
            store.checkAvailable();
            state = "ready";
            // Every rule has seen the whole day by now. Until the next one is loaded, everybody still sees this one.
            if (day.hasNext() && data.equals(day.end()) && !Instant.now().isBefore(nextLoad)) {
                LocalDate next = day.next();
                day.loadNext(prepared(source.loadDay(next), next + ", one of FIELDWATCH_TUNING_ENGINE_NEXT_DAYS"));
                log.info("The replay goes on with {}", next);
            }
        } catch (Exception e) {
            state = "failed";
            nextLoad = Instant.now().plus(pause);
            log.error("Engine run failed, will retry: {}", cause(e));
        }
    }

    private List<Delivery> prepared(List<Delivery> rows, String day) {
        if (rows.isEmpty()) throw new IllegalStateException("No deliveries found for " + day);
        log.info("Loaded {} deliveries", rows.size());
        // Before the first flag, so it has a supervisor. An area without a single delivery needs one too.
        demo.seed(rows.stream().map(Delivery::areaPath).toList(), hcm.areas().values());
        return rows;
    }

    /** A check that cannot read its own data does not hold back the others. The run still counts as failed, so it is repeated. */
    private void runChecks(RunContext context, List<Rule> active) {
        Instant now = day.now(); // a flag's deadlines start when it is raised, also when a rule changes long after the campaign day
        RuntimeException failure = null;
        List<Rule> order = active.stream().sorted(Comparator.comparing(r -> failedAt.getOrDefault(r.id(), Instant.MIN))).toList();
        for (Rule rule : order) {
            try {
                List<Finding> findings = team.only(rules.run(rule, context));
                long created = findings.stream().filter(f -> store.save(f, now)).count();
                failedAt.remove(rule.id());
                log.info("{} at {}: {} findings, {} new flags", rule.id(), context.now(), findings.size(), created);
            } catch (HcmDatabase.RestingException e) {
                failure = failure == null ? e : failure; // not this check's fault, so it keeps its place
            } catch (RuntimeException e) {
                failedAt.put(rule.id(), Instant.now());
                log.warn("{} failed: {}", rule.id(), cause(e));
                failure = e;
            }
        }
        // Also after a failed check, because the other checks may have found flags that belong together.
        int grouped = cases.group(now);
        if (grouped > 0) log.info("Put {} flags into cases", grouped);
        if (failure != null) throw failure;
    }

    private static String cause(Exception e) {
        return NestedExceptionUtils.getMostSpecificCause(e).getMessage();
    }
}
