package org.egov.fieldwatch.engine;

import jakarta.annotation.PostConstruct;
import java.time.Duration;
import java.time.Instant;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.egov.fieldwatch.auth.DemoSupervisors;
import org.egov.fieldwatch.checks.Delivery;
import org.egov.fieldwatch.checks.Finding;
import org.egov.fieldwatch.checks.Rule;
import org.egov.fieldwatch.checks.RuleBook;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.config.TuningProperties;
import org.egov.fieldwatch.store.FindingStore;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.NestedExceptionUtils;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Loads the day once, then runs the checks each time the campaign clock has moved. */
@Component
public class EngineRunner {
    private static final Logger log = LoggerFactory.getLogger(EngineRunner.class);

    private final FieldWatchProperties properties;
    private final DeliverySource source;
    private final HcmDatabase hcm;
    private final CampaignDay day;
    private final RuleBook rules;
    private final FindingStore store;
    private final DemoSupervisors demo;
    /** Rest after a failed read, because all teams share that database. */
    Duration pause;
    /** A check that failed goes last in the next run, so one slow read cannot keep the others waiting. */
    private final Map<String, Instant> failedAt = new HashMap<>();
    private Instant nextLoad = Instant.MIN;
    private Instant lastRun;
    private volatile String state = "not_configured";

    EngineRunner(FieldWatchProperties properties, DeliverySource source, HcmDatabase hcm, CampaignDay day, RuleBook rules,
                 FindingStore store, DemoSupervisors demo, TuningProperties tuning) {
        this.properties = properties;
        this.pause = tuning.engine().retryAfterFailure();
        this.source = source;
        this.hcm = hcm;
        this.day = day;
        this.rules = rules;
        this.store = store;
        this.demo = demo;
    }

    @PostConstruct
    void saveRules() {
        store.saveRules(rules.rules());
    }

    public String state() {
        return state;
    }

    @Scheduled(fixedDelayString = "${fieldwatch.run-every-ms}")
    void tick() {
        if (!properties.hasSource() || !day.isLoaded() && Instant.now().isBefore(nextLoad)) return;
        try {
            if (!day.isLoaded()) {
                state = "loading";
                List<Delivery> rows = source.loadDay();
                if (rows.isEmpty()) throw new IllegalStateException("No deliveries found for FIELDWATCH_DAY");
                log.info("Loaded {} deliveries", rows.size());
                // Before the first flag, so it has a supervisor. An area without a single delivery needs one too.
                demo.seed(rows.stream().map(Delivery::areaPath).toList(), hcm.areas().values());
                day.load(rows);
            }
            Instant now = day.now();
            if (!now.equals(lastRun)) {
                runChecks(now);
                lastRun = now;
            }
            store.checkAvailable();
            state = "ready";
        } catch (Exception e) {
            state = "failed";
            nextLoad = Instant.now().plus(pause);
            log.error("Engine run failed, will retry: {}", cause(e));
        }
    }

    /** A check that cannot read its own data does not hold back the others. The run still counts as failed, so it is repeated. */
    private void runChecks(Instant now) {
        List<Delivery> arrived = day.arrivedBy(now);
        RuntimeException failure = null;
        List<Rule> order = rules.enabled().stream().sorted(Comparator.comparing(r -> failedAt.getOrDefault(r.id(), Instant.MIN))).toList();
        for (Rule rule : order) {
            try {
                List<Finding> findings = rules.run(rule, arrived, properties.campaign(), properties.timezone());
                long created = findings.stream().filter(f -> store.save(f, now)).count();
                failedAt.remove(rule.id());
                log.info("{} at {}: {} findings, {} new flags", rule.id(), now, findings.size(), created);
            } catch (HcmDatabase.RestingException e) {
                failure = failure == null ? e : failure; // not this check's fault, so it keeps its place
            } catch (RuntimeException e) {
                failedAt.put(rule.id(), Instant.now());
                log.warn("{} failed: {}", rule.id(), cause(e));
                failure = e;
            }
        }
        if (failure != null) throw failure;
    }

    private static String cause(Exception e) {
        return NestedExceptionUtils.getMostSpecificCause(e).getMessage();
    }
}
