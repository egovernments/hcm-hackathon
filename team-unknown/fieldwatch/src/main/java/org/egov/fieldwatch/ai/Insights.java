package org.egov.fieldwatch.ai;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.HexFormat;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import lombok.extern.slf4j.Slf4j;
import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.engine.CampaignDay;
import org.springframework.core.NestedExceptionUtils;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

/** Runs the analysis, district by district, and keeps what supervisors decide about the insights for the next run. */
@Slf4j
@Service
public class Insights {
    private static final int DISTRICT_LEVEL = 2;

    /** source is AI or STANDARD, so nobody mistakes plain counting for AI. aboutUser is a supervisor, never a field worker. */
    public record Insight(long id, String type, int priority, String confidence, String title, String summary, String likelyCause,
                          String suggestedAction, String coaching, String areaPath, List<Long> flagIds, String aboutUser, String source,
                          String status, String reasonCode, String note, String decidedBy, Instant decidedAt, Instant createdAt) {}

    /** problem says why the AI's answer was not used. */
    public record Run(String status, String source, String problem, Instant startedAt, Instant finishedAt) {}

    private final AiProperties properties;
    private final FactCollector collector;
    private final InsightModel ai;
    private final StandardAnalysis standard;
    private final InsightChecker checker;
    private final InsightStore store;
    private final CampaignDay day;
    private final ObjectMapper json;
    private final Set<String> running = ConcurrentHashMap.newKeySet();
    // Its own thread: the checks and alerts share Spring's scheduler thread and must not wait for the AI.
    private final ExecutorService worker = Executors.newSingleThreadExecutor(r -> new Thread(r, "ai-insights"));

    Insights(AiProperties properties, FactCollector collector, InsightModel ai, StandardAnalysis standard, InsightChecker checker,
             InsightStore store, CampaignDay day, ObjectMapper mapper) {
        this.properties = properties;
        this.collector = collector;
        this.ai = ai;
        this.standard = standard;
        this.checker = checker;
        this.store = store;
        this.day = day;
        this.json = mapper.copy().setSerializationInclusion(JsonInclude.Include.NON_NULL);
    }

    @PostConstruct
    void start() {
        store.failUnfinished(Instant.now());
    }

    @PreDestroy
    void stop() {
        worker.shutdownNow();
    }

    @Scheduled(initialDelayString = "${fieldwatch.ai.first-run-ms:60000}", fixedDelayString = "${fieldwatch.ai.every-ms:1800000}")
    void onSchedule() {
        if (!usesAi()) return;
        try {
            collector.scopes().forEach(scope -> queue(scope, "schedule"));
        } catch (Exception e) {
            log.error("Could not start the AI run, will retry: {}", NestedExceptionUtils.getMostSpecificCause(e).getMessage());
        }
    }

    /** Insights are asked from the AI: switched on, and an AI agent is connected. */
    public boolean usesAi() {
        return properties.enabled() && ai.isOn();
    }

    public List<Insight> list(Viewer viewer, String status) {
        return store.list(viewer, status);
    }

    public Optional<Insight> find(long id, Viewer viewer) {
        return store.find(id, viewer);
    }

    public Optional<Run> lastRun(Viewer viewer) {
        return store.lastRun(viewer);
    }

    public Instant now() {
        return day.now();
    }

    /** @return false when it was decided or replaced in the meantime */
    public boolean decide(long id, boolean accepted, String reason, String note, Viewer viewer) {
        return store.decide(id, accepted ? "ACCEPTED" : "REJECTED", reason, note, viewer.userId(), day.now());
    }

    public boolean mayRun(Viewer viewer) {
        return viewer.assignments().stream().anyMatch(a -> a.level() >= DISTRICT_LEVEL);
    }

    /** Starts a run for each district the user looks after, and returns at once. */
    public int run(Viewer viewer) {
        List<String> mine = viewer.assignments().stream().filter(a -> a.level() >= DISTRICT_LEVEL).map(Viewer.Area::path).toList();
        return (int) collector.scopes().stream().filter(s -> mine.stream().anyMatch(m -> m.startsWith(s) || s.startsWith(m)))
                .filter(s -> queue(s, viewer.userId())).count();
    }

    private boolean queue(String scope, String requestedBy) {
        if (!running.add(scope)) return false;
        worker.execute(() -> {
            try {
                analyse(scope, requestedBy);
            } catch (Exception e) {
                log.error("AI run failed: {}", NestedExceptionUtils.getMostSpecificCause(e).getClass().getSimpleName());
            } finally {
                running.remove(scope);
            }
        });
        return true;
    }

    /** One district, from its facts to saved insights. */
    void analyse(String scope, String requestedBy) {
        Facts facts = collector.collect(scope, day.now());
        if (facts.flags().isEmpty()) return;
        String text = write(facts);
        String hash = hash(text);
        if (usesAi() && store.alreadyAnalysed(scope, hash)) return;
        long run = store.start(scope, requestedBy, hash, day.now());
        try {
            InsightModel.Answer answer = null;
            String problem = null;
            if (usesAi()) {
                try {
                    answer = ai.analyse(text);
                } catch (InsightModel.Unavailable e) {
                    problem = e.getMessage();
                    log.warn("Standard insights are used: {}", problem);
                }
            }
            Reply reply = answer == null ? standard.analyse(facts) : answer.reply();
            List<InsightChecker.Checked> kept = checker.check(reply, facts);
            int dropped = reply.insights().size() - kept.size();
            store.finish(run, scope, answer == null ? "STANDARD" : "AI", answer, kept, dropped, problem, day.now());
            log.info("AI run {}: {} insights kept, {} dropped", run, kept.size(), dropped);
        } catch (RuntimeException e) {
            store.fail(run, "The analysis failed", day.now());
            throw e;
        }
    }

    private String write(Facts facts) {
        try {
            return json.writeValueAsString(facts);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }

    private static String hash(String text) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
