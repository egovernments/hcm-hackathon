package org.egov.fieldwatch.api;

import static org.egov.fieldwatch.store.FlagScope.DISMISSAL_REASON;
import static org.egov.fieldwatch.store.FlagScope.MINE;
import static org.egov.fieldwatch.store.FlagScope.MOST_URGENT;
import static org.egov.fieldwatch.store.FlagScope.OPEN;
import static org.egov.fieldwatch.store.FlagScope.READABLE;
import static org.egov.fieldwatch.store.FlagScope.WITH_RULE;
import static org.egov.fieldwatch.store.FlagScope.WORKER_NAME;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.math.BigDecimal;
import java.sql.Array;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Arrays;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.egov.fieldwatch.ai.FlagOrder;
import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.engine.AreaNames;
import org.egov.fieldwatch.engine.CampaignDay;
import org.egov.fieldwatch.store.FlagScope;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
class FlagRepository {
    record Current(long id, String status, int rowVersion, ObjectNode context, int level, String areaPath) {}

    private final JdbcClient db;
    private final ObjectMapper mapper;
    private final FlagOrder order;
    private final CampaignDay day;
    private final FlagScope scope;
    private final AreaNames names;
    private final PenaltyRepository penalties;

    FlagRepository(JdbcClient db, ObjectMapper mapper, FlagScope scope, FlagOrder order, CampaignDay day, AreaNames names, PenaltyRepository penalties) {
        this.db = db;
        this.mapper = mapper;
        this.scope = scope;
        this.order = order;
        this.day = day;
        this.names = names;
        this.penalties = penalties;
    }

    Dto.FlagPage search(FlagFilter filter, boolean suggested, int limit, long offset, Viewer viewer) {
        Map<String, Object> params = new HashMap<>();
        String where = " WHERE " + READABLE + filter.conditions(params);
        long total = scope.query("SELECT count(*) FROM flag f" + where, viewer).params(params).query(Long.class).single();
        params.put("limit", limit);
        params.put("offset", offset);
        boolean shown = order.isShown();
        params.put("shown", shown);
        params.put("suggested", shown && suggested);
        params.put("now", day.now().atOffset(ZoneOffset.UTC));
        String sql = "SELECT f.*, r.body, o.priority, o.because, " + WORKER_NAME + " AS worker_name FROM flag f" + WITH_RULE
                + " LEFT JOIN flag_order o ON o.flag_id = f.id AND f.status = 'NEW' AND :shown" + where
                + " ORDER BY " + MINE + " DESC, CASE WHEN NOT :suggested THEN 0 WHEN f.ack_due_at <= :now THEN 0"
                + " WHEN o.priority = 'FIRST' THEN 1 WHEN o.priority = 'LATER' THEN 3 ELSE 2 END, " + MOST_URGENT + " LIMIT :limit OFFSET :offset";
        List<Dto.FlagItem> items = scope.query(sql, viewer).params(params).query((rs, n) -> new Dto.FlagItem(rs.getLong("id"),
                read(rs, "body").path("title").asText(), rs.getString("severity"), rs.getString("status"), rs.getInt("level"),
                rs.getString("tenant"), rs.getString("campaign"), rs.getString("worker_ref"), rs.getString("worker_name"), rs.getString("area_path"),
                names.of(rs.getString("area_path")), time(rs, "event_at"), time(rs, "ack_due_at"),
                rs.getString("rule_id"), rs.getInt("row_version"), rs.getString("priority"), texts(rs, "because"),
                rs.getObject("analysis_id", Long.class))).list();
        long next = offset + items.size();
        return new Dto.FlagPage(items, total, next < total ? String.valueOf(next) : null, shown);
    }

    /** Empty when the flag does not exist, lies outside the viewer's areas or is not reported to them: callers cannot tell which. */
    Optional<Dto.Flag> find(long id, Viewer viewer) {
        return scope.query("SELECT f.*, r.body, " + WORKER_NAME + " AS worker_name FROM flag f" + WITH_RULE + " WHERE f.id = :id AND "
                + READABLE, viewer).param("id", id).query((rs, n) -> {
            JsonNode rule = read(rs, "body");
            String status = rs.getString("status");
            // Read-only for everyone but the field supervisor, and for them too once it is reported, so the dashboard shows no buttons.
            List<Move> actions = viewer.canAct(rs.getString("area_path"), rs.getInt("level")) ? Move.allowedFrom(status) : List.of();
            BigDecimal measured = rs.getBigDecimal("measured"), threshold = rs.getBigDecimal("threshold");
            return new Dto.Flag(id, status, rs.getString("severity"), rs.getInt("level"), rs.getInt("row_version"),
                    rule.path("title").asText(), explain(rule, measured, threshold), rule.path("innocent_reason").asText(),
                    rs.getString("tenant"), rs.getString("campaign"), rs.getString("worker_ref"), rs.getString("worker_name"), rs.getString("area_path"),
                    names.of(rs.getString("area_path")), rs.getObject("day", LocalDate.class),
                    new Dto.RuleInfo(rs.getString("rule_id"), rs.getInt("rule_version"), rule.path("params")),
                    measured, threshold, read(rs, "evidence"), read(rs, "context"), time(rs, "event_at"),
                    time(rs, "detected_at"), time(rs, "ack_due_at"), time(rs, "close_due_at"), actions, List.of(),
                    time(rs, "created_at"), time(rs, "changed_at"), null, rs.getObject("analysis_id", Long.class));
        }).optional().map(flag -> flag.with(trail(id), penalties.find(id).orElse(null)));
    }

    private List<Dto.TrailItem> trail(long id) {
        return db.sql("SELECT * FROM flag_event WHERE flag_id = ? ORDER BY id").param(id)
                .query((rs, n) -> new Dto.TrailItem(time(rs, "at"), rs.getString("actor"), rs.getString("action"),
                        rs.getString("from_status"), rs.getString("to_status"), rs.getString("reason_code"), rs.getString("note"),
                        rs.getObject("case_id", Long.class))).list();
    }

    Optional<Current> lock(long id, Viewer viewer) {
        return scope.query("SELECT f.id, f.status, f.row_version, f.context, f.level, f.area_path FROM flag f WHERE f.id = :id AND " + READABLE + " FOR UPDATE", viewer)
                .param("id", id)
                .query((rs, n) -> new Current(id, rs.getString("status"), rs.getInt("row_version"), (ObjectNode) read(rs, "context"),
                        rs.getInt("level"), rs.getString("area_path")))
                .optional();
    }

    void saveContext(long id, ObjectNode context) {
        db.sql("UPDATE flag SET context = ?::jsonb, row_version = row_version + 1 WHERE id = ?")
                .params(context.toString(), id).update();
    }

    void saveMove(long id, ObjectNode context, String status) {
        db.sql("""
                UPDATE flag SET context = :context::jsonb, status = :status, row_version = row_version + 1, ack_due_at = NULL,
                       close_due_at = CASE WHEN :final THEN NULL ELSE close_due_at END WHERE id = :id""")
                .param("context", context.toString()).param("status", status).param("final", Move.FINAL.contains(status))
                .param("id", id).update();
    }

    void audit(long id, String actor, String action, String from, String to, String reason, String note, ObjectNode changes, Instant at, Long caseId) {
        db.sql("""
                INSERT INTO flag_event (flag_id, actor, action, from_status, to_status, reason_code, note, changes, at, case_id)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?, ?::bigint)""")
                .params(Arrays.asList(id, actor, action, from, to, reason, note,
                        changes.isEmpty() ? null : changes.toString(), at.atOffset(ZoneOffset.UTC), caseId)).update();
    }

    /** Counts only flags the viewer may see, so a link cannot reveal a flag in another area. */
    long countExisting(List<Long> ids, Viewer viewer) {
        return ids.isEmpty() ? 0 : scope.query("SELECT count(*) FROM flag f WHERE f.id IN (:ids) AND " + READABLE, viewer)
                .param("ids", ids).query(Long.class).single();
    }

    /** The newest first, and how each one ended. Only flags the viewer may see. */
    List<Dto.WorkerFlag> othersOfWorker(Dto.Flag flag, Viewer viewer) {
        if (flag.workerRef() == null) return List.of();
        return scope.query("SELECT f.id, f.status, f.event_at, r.body->>'title' AS title, " + DISMISSAL_REASON + " AS reason_code FROM flag f" + WITH_RULE
                + " WHERE f.worker_ref = :worker AND f.id <> :id AND " + READABLE + " ORDER BY f.event_at DESC, f.id DESC LIMIT 50", viewer)
                .param("worker", flag.workerRef()).param("id", flag.id())
                .query((rs, n) -> new Dto.WorkerFlag(rs.getLong("id"), rs.getString("title"), rs.getString("status"), rs.getString("reason_code"),
                        time(rs, "event_at"))).list();
    }

    Dto.Summary summary(Viewer viewer) {
        List<Dto.AreaCount> areas = scope.query("""
                SELECT f.area_path, count(*) AS open, count(*) FILTER (WHERE f.severity = 'high') AS high
                FROM flag f WHERE\s""" + OPEN + " AND " + READABLE + " GROUP BY f.area_path ORDER BY high DESC, open DESC, f.area_path", viewer)
                .query((rs, n) -> new Dto.AreaCount(rs.getString(1), names.of(rs.getString(1)), rs.getLong(2), rs.getLong(3))).list();
        long escalated = scope.query("SELECT count(*) FROM flag f WHERE f.level > 1 AND " + OPEN + " AND " + READABLE, viewer).query(Long.class).single();
        return new Dto.Summary(areas.stream().mapToLong(Dto.AreaCount::open).sum(),
                areas.stream().mapToLong(Dto.AreaCount::high).sum(), escalated, areas);
    }

    private static String explain(JsonNode rule, BigDecimal measured, BigDecimal threshold) {
        String text = rule.path("explanation").asText().replace("{measured}", measured.stripTrailingZeros().toPlainString())
                .replace("{threshold}", threshold.stripTrailingZeros().toPlainString());
        for (Iterator<Map.Entry<String, JsonNode>> it = rule.path("params").fields(); it.hasNext(); ) {
            var p = it.next();
            text = text.replace("{" + p.getKey() + "}", p.getValue().asText());
        }
        for (JsonNode condition : rule.path("when")) {
            text = text.replace("{" + condition.path("metric").asText() + "}", condition.path("limit").asText());
        }
        return text;
    }

    private static List<String> texts(ResultSet rs, String column) throws SQLException {
        Array values = rs.getArray(column);
        return values == null ? List.of() : List.of((String[]) values.getArray());
    }

    private JsonNode read(ResultSet rs, String column) throws SQLException {
        try {
            return mapper.readTree(rs.getString(column));
        } catch (JsonProcessingException e) {
            throw new SQLException("Bad JSON in " + column, e);
        }
    }

    private static Instant time(ResultSet rs, String column) throws SQLException {
        OffsetDateTime t = rs.getObject(column, OffsetDateTime.class);
        return t == null ? null : t.toInstant();
    }
}
