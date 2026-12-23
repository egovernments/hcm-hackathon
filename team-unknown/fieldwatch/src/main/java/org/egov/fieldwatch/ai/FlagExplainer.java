package org.egov.fieldwatch.ai;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import java.io.IOException;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.TreeMap;
import java.util.concurrent.ConcurrentHashMap;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/**
 * Says in plain words why a flag was raised. The rule has already decided the flag; this changes only how it reads.
 * Empty whenever there is no good text, and the caller then shows the rule's own sentence.
 */
@Component
public class FlagExplainer {
    /** What a flag is about. It has no worker, area, campaign or supervisor's note, so none of them can be sent. */
    public record Subject(long id, String title, String ruleSentence, String innocentReason, BigDecimal measured,
                          BigDecimal threshold, JsonNode params, JsonNode evidence) {}

    /** What Claude sees. */
    record Facts(String title, String ruleSentence, String innocentReason, String measured, String limit,
                 Map<String, Object> settings, Map<String, Object> evidence) {}

    private record Saved(String text) {}

    static final int MAX_TEXT = 400;
    private static final Duration PAUSE = Duration.ofMinutes(1);
    private static final DateTimeFormatter LOCAL = DateTimeFormatter.ofPattern("d MMMM, HH:mm", Locale.ENGLISH);
    private static final Logger log = LoggerFactory.getLogger(FlagExplainer.class);

    private final AiProperties properties;
    private final WordingModel claude;
    private final JdbcClient db;
    private final ObjectMapper json;
    private final ZoneId zone;
    private final String instructions;
    private final Set<Long> asking = ConcurrentHashMap.newKeySet();
    private volatile Instant pausedUntil = Instant.MIN;

    FlagExplainer(AiProperties properties, WordingModel claude, JdbcClient db, ObjectMapper mapper, FieldWatchProperties engine) throws IOException {
        this.properties = properties;
        this.claude = claude;
        this.db = db;
        this.json = mapper.copy().enable(SerializationFeature.ORDER_MAP_ENTRIES_BY_KEYS);
        this.zone = engine.timezone();
        this.instructions = new ClassPathResource("ai/wording.md").getContentAsString(StandardCharsets.UTF_8);
    }

    public Optional<String> explain(Subject flag) {
        if (!properties.enabled() || !properties.wording()) return Optional.empty();
        String facts = write(facts(flag));
        String hash = Insights.hash(properties.model() + instructions + facts);
        Optional<Saved> saved = db.sql("SELECT text FROM ai_wording WHERE flag_id = ? AND facts_hash = ?")
                .params(flag.id(), hash).query((rs, n) -> new Saved(rs.getString("text"))).optional();
        if (saved.isPresent()) return Optional.ofNullable(saved.get().text());
        // After a problem, nobody waits for Claude for a minute. Two people opening one flag cost one request.
        if (Instant.now().isBefore(pausedUntil) || !asking.add(flag.id())) return Optional.empty();
        try {
            WordingModel.Answer answer = claude.word(instructions, facts);
            String problem = problem(answer.text(), facts, flag.measured());
            if (problem != null) log.warn("The wording of flag {} was not used: {}", flag.id(), problem);
            String text = problem == null ? answer.text().strip() : null;
            save(flag.id(), hash, text, answer.model());
            return Optional.ofNullable(text);
        } catch (InsightModel.Unavailable e) {
            pausedUntil = Instant.now().plus(PAUSE);
            log.warn("The rule's own sentence is used: {}", e.getMessage());
            return Optional.empty();
        } finally {
            asking.remove(flag.id());
        }
    }

    /** A refused text is saved as null, so the same facts are not paid for twice. */
    private void save(long id, String hash, String text, String model) {
        db.sql("""
                INSERT INTO ai_wording (flag_id, facts_hash, text, model, created_at) VALUES (:id, :hash, :text, :model, now())
                ON CONFLICT (flag_id) DO UPDATE SET facts_hash = :hash, text = :text, model = :model, created_at = now()""")
                .param("id", id).param("hash", hash).param("text", text).param("model", model).update();
    }

    private Facts facts(Subject flag) {
        return new Facts(flag.title(), flag.ruleSentence(), flag.innocentReason(), plain(flag.measured()), plain(flag.threshold()),
                safe(flag.params()), safe(flag.evidence()));
    }

    /** Only numbers, yes or no, and times, in local time. Any other text could name someone or something, so it stays here. */
    private Map<String, Object> safe(JsonNode node) {
        Map<String, Object> kept = new TreeMap<>();
        node.fields().forEachRemaining(e -> {
            JsonNode value = e.getValue();
            if (value.isNumber() || value.isBoolean()) kept.put(e.getKey(), value);
            if (value.isTextual()) localTime(value.asText()).ifPresent(t -> kept.put(e.getKey(), t));
        });
        return kept;
    }

    private Optional<String> localTime(String text) {
        try {
            return Optional.of(LOCAL.format(Instant.parse(text).atZone(zone)));
        } catch (DateTimeParseException e) {
            return Optional.empty();
        }
    }

    /** Null when the text is fine. */
    static String problem(String text, String facts, BigDecimal measured) {
        if (text == null || text.isBlank()) return "it is empty";
        if (text.length() > MAX_TEXT) return "it is too long";
        if (InsightChecker.isUnfair(text)) return "the wording is not fair";
        Set<BigDecimal> used = InsightChecker.numbers(text);
        if (!InsightChecker.numbers(facts).containsAll(used)) return "a number is not in the data";
        return used.contains(measured) ? null : "the measured number is missing";
    }

    private static String plain(BigDecimal number) {
        return number.stripTrailingZeros().toPlainString();
    }

    private String write(Facts facts) {
        try {
            return json.writeValueAsString(facts);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }
}
