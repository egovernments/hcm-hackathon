package org.egov.fieldwatch.ai;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.sql.Array;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.egov.fieldwatch.ai.MaskedFlags.Because;
import org.egov.fieldwatch.ai.MaskedFlags.Decided;
import org.egov.fieldwatch.ai.MaskedFlags.Look;
import org.egov.fieldwatch.checks.Rule;
import org.egov.fieldwatch.checks.RuleBook;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/**
 * Asks the AI agent which new flags to look at first. It only suggests an order: nothing is hidden, closed or changed, and severity,
 * timers and alerts stay as they are. Without the agent there is no suggestion and the list keeps its usual order.
 */
@Component
public class FlagOrder {
    private static final Logger log = LoggerFactory.getLogger(FlagOrder.class);
    private static final int LINES_PER_CALL = 100;

    enum Priority { FIRST, NORMAL, LATER }

    @JsonIgnoreProperties(ignoreUnknown = true)
    record Assessment(String ref, Priority priority, List<Because> because) {}

    @JsonIgnoreProperties(ignoreUnknown = true)
    record Answer(List<Assessment> assessments) {}

    private record Suggested(Priority priority, List<Because> because) {}

    private record Open(long id, boolean isNew, String rule, String severity, BigDecimal measured, BigDecimal limit, String worker, String area, LocalDate day) {
        /** The worker's day, or the area's when the flag is not about a worker. */
        List<Object> subject() {
            return List.of(worker != null ? worker : area, day);
        }
    }

    private final JdbcClient db;
    private final AgentClient agent;
    private final AgentProperties settings;
    private final FieldWatchProperties properties;
    private final RuleBook book;
    private final ObjectMapper mapper;

    FlagOrder(JdbcClient db, AgentClient agent, AgentProperties settings, FieldWatchProperties properties, RuleBook book, ObjectMapper mapper) {
        this.db = db;
        this.agent = agent;
        this.settings = settings;
        this.properties = properties;
        this.book = book;
        this.mapper = mapper;
    }

    /** Whether the flag list offers the suggested order. */
    public boolean isShown() {
        return settings.showFlagOrder() && agent.isOn();
    }

    /** Looks at the new flags and asks about those that look different from anything asked before. */
    void refresh() {
        if (!agent.isOn()) return;
        List<Open> flags = flags();
        if (flags.stream().noneMatch(Open::isNew)) return;
        List<Decided> decided = decided();
        Map<Long, Look> looks = looks(flags, decided);
        Map<Long, String> saved = db.sql("SELECT flag_id, look FROM flag_order WHERE tenant = ? AND campaign = ?")
                .params(properties.tenant(), properties.campaign()).query((rs, n) -> Map.entry(rs.getLong(1), rs.getString(2))).list().stream()
                .collect(Collectors.toMap(Map.Entry::getKey, Map.Entry::getValue));
        Map<Look, List<Long>> open = new LinkedHashMap<>();
        looks.forEach((id, look) -> {
            if (!look.key().equals(saved.get(id))) open.computeIfAbsent(look, l -> new ArrayList<>()).add(id);
        });
        Map<String, Suggested> known = known();
        List<Look> unknown = new ArrayList<>();
        open.forEach((look, ids) -> {
            Suggested before = known.get(look.key());
            if (before == null) unknown.add(look);
            else save(ids, look, before);
        });
        for (int i = 0; i < unknown.size(); i += LINES_PER_CALL) {
            List<Look> lines = unknown.subList(i, Math.min(i + LINES_PER_CALL, unknown.size()));
            Map<Look, Suggested> answers = ask(lines, decided);
            lines.forEach(look -> save(open.get(look), look, answers.get(look)));
        }
        if (!unknown.isEmpty()) log.info("Suggested an order for {} kinds of new flags", unknown.size());
    }

    private Map<Look, Suggested> ask(List<Look> lines, List<Decided> decided) {
        Map<String, Look> byRef = new LinkedHashMap<>();
        lines.forEach(look -> byRef.put("F" + (byRef.size() + 1), look));
        Set<String> rules = lines.stream().map(Look::rule).collect(Collectors.toCollection(LinkedHashSet::new));
        Map<String, Rule> texts = rulesById();
        MaskedFlags masked = new MaskedFlags(rules.stream().map(texts::get).filter(Objects::nonNull)
                .map(r -> MaskedFlags.history(r.id(), r.title(), r.innocentReason(), decided)).toList(),
                byRef.entrySet().stream().map(e -> MaskedFlags.Line.of(e.getKey(), e.getValue())).toList());
        Answer answer = agent.ask("/fieldwatch-agent/flag/v1/_prioritize", json(masked), Answer.class);
        Map<Look, Suggested> checked = new HashMap<>();
        for (Assessment a : answer.assessments() == null ? List.<Assessment>of() : answer.assessments()) {
            Look look = a == null ? null : byRef.remove(a.ref()); // removed, so a second answer for the same flag does nothing
            if (look != null) checked.put(look, check(a, look));
        }
        // No usable answer for a line is saved as well, for these flags only. Otherwise the same question would be asked, and paid for,
        // at every round. It is not reused for later flags, see known().
        lines.forEach(look -> checked.putIfAbsent(look, new Suggested(Priority.NORMAL, List.of())));
        return checked;
    }

    /** Reasons that are not true for the flag are left out. A priority with no true reason that speaks for it is not used. */
    private static Suggested check(Assessment a, Look look) {
        List<Because> reasons = a.because() == null ? List.of() : a.because().stream().filter(Objects::nonNull).distinct().filter(b -> b.isTrueFor(look)).limit(3).toList();
        if (a.priority() == null || reasons.stream().noneMatch(b -> b.supports(a.priority()))) {
            log.warn("A suggestion for {} was dropped: no true reason speaks for it", look.rule());
            return new Suggested(Priority.NORMAL, List.of());
        }
        // A flag of high severity never goes to the end.
        boolean kept = a.priority() == Priority.LATER && look.severity().equals("high");
        return new Suggested(kept ? Priority.NORMAL : a.priority(), reasons);
    }

    /** The rules of the file and those that run now, which include the learned ones. */
    Map<String, Rule> rulesById() {
        return Stream.concat(book.rules().stream(), book.enabled().stream()).collect(Collectors.toMap(Rule::id, r -> r, (file, now) -> now));
    }

    private static Map<Long, Look> looks(List<Open> flags, List<Decided> decided) {
        Map<List<Object>, Set<String>> rulesOf = new HashMap<>();
        Map<List<Object>, Integer> nearby = new HashMap<>();
        for (Open f : flags) {
            rulesOf.computeIfAbsent(f.subject(), s -> new HashSet<>()).add(f.rule());
            nearby.merge(List.of(f.rule(), f.area(), f.day()), 1, Integer::sum);
        }
        Map<List<Object>, MaskedFlags.History> histories = new HashMap<>();
        Map<Long, Look> looks = new LinkedHashMap<>();
        for (Open f : flags) {
            if (!f.isNew()) continue;
            MaskedFlags.Band band = MaskedFlags.band(f.measured(), f.limit());
            looks.put(f.id(), new Look(f.rule(), f.severity(), band, Math.min(3, rulesOf.get(f.subject()).size() - 1),
                    MaskedFlags.nearby(nearby.get(List.<Object>of(f.rule(), f.area(), f.day()))),
                    histories.computeIfAbsent(List.of(f.rule(), f.measured()), k -> MaskedFlags.history(f.rule(), f.measured(), decided))));
        }
        return looks;
    }

    private List<Open> flags() {
        return db.sql("""
                SELECT id, status = 'NEW', rule_id, severity, measured, threshold, worker_ref, area_path, day FROM flag
                WHERE campaign = ? AND tenant = ? ORDER BY id""").params(properties.campaign(), properties.tenant())
                .query((rs, n) -> new Open(rs.getLong(1), rs.getBoolean(2), rs.getString(3), rs.getString(4), rs.getBigDecimal(5), rs.getBigDecimal(6),
                        rs.getString(7), rs.getString(8), rs.getObject(9, LocalDate.class))).list();
    }

    /** What supervisors of this state decided, in this campaign and earlier ones. This is what the suggestions learn from. */
    List<Decided> decided() {
        return db.sql("""
                SELECT f.rule_id, f.measured, f.status <> 'DISMISSED',
                       (SELECT e.reason_code FROM flag_event e WHERE e.flag_id = f.id AND e.to_status = 'DISMISSED' ORDER BY e.id DESC LIMIT 1)
                FROM flag f WHERE f.tenant = ? AND f.status IN ('VALIDATED', 'ACTION', 'CLOSED', 'DISMISSED')""").param(properties.tenant())
                .query((rs, n) -> new Decided(rs.getString(1), rs.getBigDecimal(2), rs.getBoolean(3), rs.getString(4))).list();
    }

    /**
     * Answers that can be reused for new flags that look the same. A line the AI left out, or answered without a true reason, is saved
     * for its own flags but not reused: a later flag that looks the same is asked about again, so one gap does not stick all campaign.
     */
    private Map<String, Suggested> known() {
        Map<String, Suggested> known = new HashMap<>();
        db.sql("""
                SELECT DISTINCT ON (look) look, priority, because FROM flag_order
                WHERE tenant = ? AND campaign = ? AND cardinality(because) > 0 ORDER BY look, assessed_at DESC""")
                .params(properties.tenant(), properties.campaign()).query(rs -> {
                    Array because = rs.getArray(3);
                    List<Because> reasons = new ArrayList<>();
                    for (String b : (String[]) because.getArray()) reasons.add(Because.valueOf(b));
                    known.put(rs.getString(1), new Suggested(Priority.valueOf(rs.getString(2)), reasons));
                });
        return known;
    }

    private void save(List<Long> ids, Look look, Suggested s) {
        db.sql("""
                INSERT INTO flag_order (flag_id, tenant, campaign, look, priority, because, assessed_at)
                SELECT id, :tenant, :campaign, :look, :priority, CAST(:because AS text[]), :at FROM unnest(CAST(:ids AS bigint[])) AS f(id)
                ON CONFLICT (flag_id) DO UPDATE SET look = EXCLUDED.look, priority = EXCLUDED.priority, because = EXCLUDED.because, assessed_at = EXCLUDED.assessed_at""")
                .param("tenant", properties.tenant()).param("campaign", properties.campaign()).param("look", look.key()).param("priority", s.priority().name())
                .param("because", s.because().stream().map(Enum::name).toArray(String[]::new)).param("at", Instant.now().atOffset(ZoneOffset.UTC))
                .param("ids", ids.toArray(Long[]::new)).update();
    }

    private String json(Object value) {
        try {
            return mapper.writeValueAsString(value);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }
}
