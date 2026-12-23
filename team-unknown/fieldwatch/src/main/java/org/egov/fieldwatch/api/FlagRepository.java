package org.egov.fieldwatch.api;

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
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.engine.AreaNames;
import org.egov.fieldwatch.engine.CampaignDay;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
class FlagRepository {
    record Current(long id, String status, int rowVersion, ObjectNode context, int level, String areaPath) {}

    private static final String OPEN = "f.status NOT IN ('CLOSED', 'DISMISSED')";
    // Only flags of this state, inside one of the viewer's areas. An area path ends with a slash, so "a1/" never matches "a10/".
    // Flags raised before the tenant column existed have none.
    private static final String IN_AREAS = " AND (f.tenant IS NULL OR f.tenant = :tenant)"
            + " AND EXISTS (SELECT 1 FROM unnest(CAST(:areas AS text[])) AS a(path) WHERE starts_with(f.area_path, a.path))";
    private final JdbcClient db;
    private final ObjectMapper mapper;
    private final FlagOrder order;
    private final CampaignDay day;
    private final AreaNames names;
    private final String tenant;

    FlagRepository(JdbcClient db, ObjectMapper mapper, FieldWatchProperties properties, FlagOrder order, CampaignDay day,
                   AreaNames names) {
        this.db = db;
        this.mapper = mapper;
        this.tenant = properties.tenant();
        this.order = order;
        this.day = day;
        this.names = names;
    }

    /** For every query that uses IN_AREAS. */
    private JdbcClient.StatementSpec scoped(String sql, Viewer viewer) {
        return db.sql(sql).param("tenant", tenant).param("areas", viewer.areaArray());
    }

    Dto.FlagPage search(FlagFilter filter, boolean suggested, int limit, long offset, Viewer viewer) {
        Map<String, Object> params = new HashMap<>();
        String where = where(filter, params) + IN_AREAS;
        long total = scoped("SELECT count(*) FROM flag f" + where, viewer).params(params).query(Long.class).single();
        params.put("limit", limit);
        params.put("offset", offset);
        boolean shown = order.isShown();
        params.put("shown", shown);
        params.put("suggested", shown && suggested);
        params.put("now", day.now().atOffset(ZoneOffset.UTC));
        List<Dto.FlagItem> items = scoped("""
                SELECT f.*, r.body, o.priority, o.because FROM flag f JOIN rule_version r ON r.rule_id = f.rule_id AND r.version = f.rule_version
                LEFT JOIN flag_order o ON o.flag_id = f.id AND f.status = 'NEW' AND :shown
                """ + where + """
                 ORDER BY CASE WHEN NOT :suggested THEN 0 WHEN f.ack_due_at <= :now THEN 0 WHEN o.priority = 'FIRST' THEN 1 WHEN o.priority = 'LATER' THEN 3 ELSE 2 END,
                          array_position(ARRAY['high','medium','low'], f.severity), f.ack_due_at NULLS LAST, f.id
                LIMIT :limit OFFSET :offset""", viewer).params(params).query((rs, n) -> new Dto.FlagItem(rs.getLong("id"),
                read(rs, "body").path("title").asText(), rs.getString("severity"), rs.getString("status"), rs.getInt("level"),
                rs.getString("tenant"), rs.getString("campaign"), rs.getString("worker_ref"), rs.getString("area_path"),
                names.of(rs.getString("area_path")), time(rs, "event_at"), time(rs, "ack_due_at"),
                rs.getString("rule_id"), rs.getInt("row_version"), rs.getString("priority"), texts(rs, "because"))).list();
        long next = offset + items.size();
        return new Dto.FlagPage(items, total, next < total ? String.valueOf(next) : null, shown);
    }

    private static String where(FlagFilter f, Map<String, Object> params) {
        StringBuilder sql = new StringBuilder(" WHERE true");
        if (!f.status().isEmpty()) add(sql, params, " AND f.status IN (:status)", "status", f.status());
        if (!f.severity().isEmpty()) add(sql, params, " AND f.severity IN (:severity)", "severity", f.severity());
        if (!f.ids().isEmpty()) add(sql, params, " AND f.id IN (:ids)", "ids", f.ids());
        if (!f.ruleIds().isEmpty()) add(sql, params, " AND f.rule_id IN (:rules)", "rules", f.ruleIds());
        if (f.area() != null) add(sql, params, " AND starts_with(f.area_path, :area)", "area", f.area());
        if (f.escalated() != null) add(sql, params, " AND (f.level > 1) = :escalated", "escalated", f.escalated());
        if (f.from() != null) add(sql, params, " AND f.day >= :from", "from", f.from());
        if (f.to() != null) add(sql, params, " AND f.day <= :to", "to", f.to());
        if (f.changedSince() != null) add(sql, params, " AND f.changed_at > :since", "since", f.changedSince().atOffset(ZoneOffset.UTC));
        return sql.toString();
    }

    private static void add(StringBuilder sql, Map<String, Object> params, String clause, String name, Object value) {
        sql.append(clause);
        params.put(name, value);
    }

    /** Empty when the flag does not exist or lies outside the viewer's areas: callers cannot tell which. */
    Optional<Dto.Flag> find(long id, Viewer viewer) {
        return scoped("""
                SELECT f.*, r.body FROM flag f JOIN rule_version r ON r.rule_id = f.rule_id AND r.version = f.rule_version
                WHERE f.id = :id""" + IN_AREAS, viewer).param("id", id).query((rs, n) -> {
            JsonNode rule = read(rs, "body");
            String status = rs.getString("status");
            // Read-only until the flag reaches the viewer's level, so the dashboard shows no buttons.
            List<Move> actions = viewer.canAct(rs.getString("area_path"), rs.getInt("level")) ? Move.allowedFrom(status) : List.of();
            BigDecimal measured = rs.getBigDecimal("measured"), threshold = rs.getBigDecimal("threshold");
            return new Dto.Flag(id, status, rs.getString("severity"), rs.getInt("level"), rs.getInt("row_version"),
                    rule.path("title").asText(), explain(rule, measured, threshold), rule.path("innocent_reason").asText(),
                    rs.getString("tenant"), rs.getString("campaign"), rs.getString("worker_ref"), rs.getString("area_path"),
                    names.of(rs.getString("area_path")), rs.getObject("day", LocalDate.class),
                    new Dto.RuleInfo(rs.getString("rule_id"), rs.getInt("rule_version"), rule.path("params")),
                    measured, threshold, read(rs, "evidence"), read(rs, "context"), time(rs, "event_at"),
                    time(rs, "detected_at"), time(rs, "ack_due_at"), time(rs, "close_due_at"), actions, List.of(),
                    time(rs, "created_at"), time(rs, "changed_at"));
        }).optional().map(flag -> flag.withTrail(trail(id)));
    }

    private List<Dto.TrailItem> trail(long id) {
        return db.sql("SELECT * FROM flag_event WHERE flag_id = ? ORDER BY id").param(id)
                .query((rs, n) -> new Dto.TrailItem(time(rs, "at"), rs.getString("actor"), rs.getString("action"),
                        rs.getString("from_status"), rs.getString("to_status"), rs.getString("reason_code"), rs.getString("note"),
                        rs.getObject("case_id", Long.class))).list();
    }

    Optional<Current> lock(long id, Viewer viewer) {
        return scoped("SELECT f.id, f.status, f.row_version, f.context, f.level, f.area_path FROM flag f WHERE f.id = :id" + IN_AREAS + " FOR UPDATE", viewer)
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
        return ids.isEmpty() ? 0 : scoped("SELECT count(*) FROM flag f WHERE f.id IN (:ids)" + IN_AREAS, viewer)
                .param("ids", ids).query(Long.class).single();
    }

    /** The newest first, and how each one ended. Only flags the viewer may see. */
    List<Dto.WorkerFlag> othersOfWorker(Dto.Flag flag, Viewer viewer) {
        if (flag.workerRef() == null) return List.of();
        return scoped("""
                SELECT f.id, f.status, f.event_at, r.body->>'title' AS title,
                       (SELECT e.reason_code FROM flag_event e WHERE e.flag_id = f.id AND e.action = 'DISMISS' ORDER BY e.id DESC LIMIT 1) AS reason_code
                FROM flag f JOIN rule_version r ON r.rule_id = f.rule_id AND r.version = f.rule_version
                WHERE f.worker_ref = :worker AND f.id <> :id""" + IN_AREAS + " ORDER BY f.event_at DESC, f.id DESC LIMIT 50", viewer)
                .param("worker", flag.workerRef()).param("id", flag.id())
                .query((rs, n) -> new Dto.WorkerFlag(rs.getLong("id"), rs.getString("title"), rs.getString("status"), rs.getString("reason_code"),
                        time(rs, "event_at"))).list();
    }

    Dto.Summary summary(Viewer viewer) {
        List<Dto.AreaCount> areas = scoped("""
                SELECT f.area_path, count(*) AS open, count(*) FILTER (WHERE f.severity = 'high') AS high
                FROM flag f WHERE\s""" + OPEN + IN_AREAS + " GROUP BY f.area_path ORDER BY high DESC, open DESC, f.area_path", viewer)
                .query((rs, n) -> new Dto.AreaCount(rs.getString(1), names.of(rs.getString(1)), rs.getLong(2), rs.getLong(3))).list();
        long escalated = scoped("SELECT count(*) FROM flag f WHERE f.level > 1 AND " + OPEN + IN_AREAS, viewer).query(Long.class).single();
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
