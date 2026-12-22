package org.egov.fieldwatch.api;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.checks.Rule;
import org.egov.fieldwatch.checks.RuleBook;
import org.egov.fieldwatch.engine.CampaignDay;
import org.egov.fieldwatch.learn.LimitAdvisor;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Keeps at most one open suggestion for each rule, and saves what people decide.
 * A rule covers the whole campaign, so suggestions count the flags of every area. They hold counts and values only.
 */
@Service
class SuggestionService {
    /** The numbers behind a suggestion. Every value is counted over all areas. */
    record Evidence(int dismissals, Map<String, Integer> reasons, BigDecimal largestDismissedMeasured,
                    BigDecimal smallestConfirmedMeasured, int wouldRemove, int confirmedKept, int confirmedTotal) {}

    record Suggestion(long id, String ruleId, String ruleTitle, String param, BigDecimal currentValue, BigDecimal proposedValue,
                      Evidence evidence, String note, String noteSource, String decision, String decidedBy, Instant decidedAt,
                      Instant createdAt) {}

    enum Decision { APPROVE, REJECT }

    private record Checked(String ruleId, boolean dismissed, String reason, BigDecimal measured) {}

    private final JdbcClient db;
    private final RuleBook rules;
    private final CampaignDay day;
    private final ObjectMapper mapper;

    SuggestionService(JdbcClient db, RuleBook rules, CampaignDay day, ObjectMapper mapper) {
        this.db = db;
        this.rules = rules;
        this.day = day;
        this.mapper = mapper;
    }

    /** Suggestions are worked out when someone looks, so they always match the flags as they are now. */
    @Transactional
    List<Suggestion> list(boolean decidedToo) {
        refresh();
        return read().stream().filter(s -> decidedToo || s.decision() == null).toList();
    }

    @Transactional
    Suggestion decide(long id, Decision decision, String note, Viewer viewer) {
        if (viewer.assignments().stream().noneMatch(a -> a.level() >= 2)) {
            throw new ApiException(403, "READ_ONLY", "Only a district supervisor or campaign manager can decide on a suggestion.");
        }
        find(id);
        refresh(); // takes the lock, so two people cannot decide at the same time
        Suggestion s = read().stream().filter(x -> x.id() == id).findFirst().orElseThrow(() ->
                new ApiException(409, "CHANGED", "This suggestion has changed. Reload and look at the new values."));
        if (s.decision() != null) throw new ApiException(409, "CHANGED", "Someone else already decided this. Reload it.");

        Instant now = day.now();
        if (decision == Decision.APPROVE) saveNewVersion(s, note, viewer, now);
        db.sql("UPDATE suggestion SET decision = :decision, decided_by = :by, decided_at = :at::timestamptz, decision_note = :note WHERE id = :id")
                .param("decision", decision.name()).param("by", viewer.userId()).param("at", now.atOffset(ZoneOffset.UTC))
                .param("note", note).param("id", id).update();
        return find(id);
    }

    /** Same rule, one version up, with the new limit. Flags already raised keep the version that raised them. */
    private void saveNewVersion(Suggestion s, String note, Viewer viewer, Instant now) {
        Rule rule = rules.active().stream().filter(r -> r.id().equals(s.ruleId())).findFirst().orElseThrow();
        Map<String, Object> params = new HashMap<>(rule.params());
        params.put(s.param(), s.proposedValue().intValueExact());
        Rule next = new Rule(rule.id(), rule.version() + 1, rule.check(), rule.title(), rule.severity(), params,
                rule.explanation(), rule.innocentReason(), rule.enabled());
        db.sql("""
                INSERT INTO rule_version (rule_id, version, body, approved_by, approved_at, note)
                VALUES (:rule, :version, :body::jsonb, :by, :at::timestamptz, :note)""")
                .param("rule", next.id()).param("version", next.version()).param("body", json(next))
                .param("by", viewer.userId()).param("at", now.atOffset(ZoneOffset.UTC)).param("note", note).update();
    }

    private void refresh() {
        db.sql("SELECT pg_advisory_xact_lock(hashtext('fieldwatch.suggestion'))").query((rs, n) -> 1).list();
        Map<String, List<Checked>> checked = db.sql("""
                SELECT f.rule_id, f.status = 'DISMISSED', f.measured,
                       (SELECT e.reason_code FROM flag_event e
                        WHERE e.flag_id = f.id AND e.action = 'DISMISS' ORDER BY e.id DESC LIMIT 1)
                FROM flag f WHERE f.status IN ('VALIDATED','ACTION','CLOSED','DISMISSED')""")
                .query((rs, n) -> new Checked(rs.getString(1), rs.getBoolean(2), rs.getString(4), rs.getBigDecimal(3).stripTrailingZeros()))
                .list().stream().collect(Collectors.groupingBy(Checked::ruleId));
        List<Suggestion> saved = read();
        for (Rule rule : rules.active()) {
            LimitAdvisor.limitOf(rule).ifPresent(limit ->
                    refresh(rule, limit.param(), checked.getOrDefault(rule.id(), List.of()),
                            saved.stream().filter(s -> s.ruleId().equals(rule.id())).toList()));
        }
    }

    private void refresh(Rule rule, String param, List<Checked> flags, List<Suggestion> saved) {
        List<Checked> falseAlarms = flags.stream()
                .filter(f -> f.dismissed() && f.reason() != null && LimitAdvisor.LIMIT_REASONS.contains(f.reason())).toList();
        List<BigDecimal> dismissed = falseAlarms.stream().map(Checked::measured).toList();
        List<BigDecimal> confirmed = flags.stream().filter(f -> !f.dismissed()).map(Checked::measured).toList();
        BigDecimal current = new BigDecimal(rule.params().get(param).toString());

        // A rejected suggestion comes back only when more people have dismissed flags since.
        boolean rejected = saved.stream().anyMatch(s -> "REJECT".equals(s.decision()) && s.evidence().dismissals() >= dismissed.size());
        BigDecimal proposed = rejected ? null : LimitAdvisor.suggest(current, dismissed, confirmed).orElse(null);

        // New values get a new id, so nobody can approve a number they have not seen.
        Suggestion open = saved.stream().filter(s -> s.decision() == null).findFirst().orElse(null);
        boolean same = open != null && proposed != null && open.param().equals(param)
                && open.currentValue().compareTo(current) == 0 && open.proposedValue().compareTo(proposed) == 0;
        if (open != null && !same) db.sql("DELETE FROM suggestion WHERE id = ?").param(open.id()).update();
        if (proposed == null) return;

        Map<String, Integer> reasons = falseAlarms.stream()
                .collect(Collectors.toMap(Checked::reason, f -> 1, Integer::sum, TreeMap::new));
        String evidence = json(new Evidence(dismissed.size(), reasons,
                dismissed.stream().max(BigDecimal::compareTo).orElseThrow(),
                confirmed.stream().min(BigDecimal::compareTo).orElse(null),
                (int) dismissed.stream().filter(v -> v.compareTo(proposed) <= 0).count(),
                (int) confirmed.stream().filter(v -> v.compareTo(proposed) > 0).count(), confirmed.size()));
        if (same) {
            db.sql("UPDATE suggestion SET evidence = ?::jsonb WHERE id = ?").params(evidence, open.id()).update();
        } else {
            db.sql("""
                    INSERT INTO suggestion (rule_id, param, current_value, proposed_value, evidence, created_at)
                    VALUES (?, ?, ?, ?, ?::jsonb, ?)""")
                    .params(rule.id(), param, current, proposed, evidence, day.now().atOffset(ZoneOffset.UTC)).update();
        }
    }

    private Suggestion find(long id) {
        return read().stream().filter(s -> s.id() == id).findFirst()
                .orElseThrow(() -> new ApiException(404, "NOT_FOUND", "Suggestion not found. It may have been replaced by a newer one."));
    }

    /** Newest first. */
    private List<Suggestion> read() {
        Map<String, Rule> byId = rules.active().stream().collect(Collectors.toMap(Rule::id, Function.identity()));
        return db.sql("""
                SELECT id, rule_id, param, current_value, proposed_value, evidence::text, decision, decided_by, decided_at, created_at
                FROM suggestion ORDER BY id DESC""")
                .query((rs, n) -> {
                    Evidence e = parse(rs.getString(6));
                    Rule rule = byId.get(rs.getString(2));
                    return new Suggestion(rs.getLong(1), rs.getString(2), rule == null ? null : rule.title(), rs.getString(3),
                            rs.getBigDecimal(4), rs.getBigDecimal(5), e, note(rs.getBigDecimal(4), rs.getBigDecimal(5), e),
                            "template", rs.getString(7), rs.getString(8), instant(rs.getTimestamp(9)), instant(rs.getTimestamp(10)));
                }).list();
    }

    private static String note(BigDecimal current, BigDecimal proposed, Evidence e) {
        return "Raising the limit from %s to %s would have removed %d of %d false alarms and kept %d of %d confirmed flags.".formatted(
                current.toPlainString(), proposed.toPlainString(), e.wouldRemove(), e.dismissals(), e.confirmedKept(), e.confirmedTotal());
    }

    private static Instant instant(java.sql.Timestamp t) {
        return t == null ? null : t.toInstant();
    }

    private Evidence parse(String json) {
        try {
            return mapper.readValue(json, Evidence.class);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }

    private String json(Object value) {
        try {
            return mapper.writeValueAsString(value);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }
}
