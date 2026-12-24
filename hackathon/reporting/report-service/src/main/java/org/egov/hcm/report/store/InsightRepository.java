package org.egov.hcm.report.store;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

@Repository
public class InsightRepository {

    private static final String FROM = " FROM insight i LEFT JOIN insight_ack a ON a.insight_id = i.id AND a.user_uuid = :user"
            + " WHERE i.tenant_id = :tenant AND i.context_id = :context AND i.boundary_code IN (:codes) AND i.template_code IN (:templates)"
            + " AND COALESCE(a.muted, false) = false";
    private static final String STALE = "(i.stale OR i.computed_at < :freshFrom)";

    public record Card(UUID id, String tenantId, String contextId, String boundaryCode, String rule, String templateCode, int priority,
            double score, String text, Map<String, Object> figures, boolean stale, Instant computedAt, boolean acknowledged) {
    }

    public record Query(String tenantId, String contextId, UUID user, Collection<String> boundaryCodes, Collection<String> templates,
            Collection<UUID> ids, Collection<String> rules, boolean includeAcknowledged, boolean includeStale, Instant freshFrom,
            int limit, int offset) {
    }

    public record Place(String contextId, String boundaryCode) {
    }

    private final JdbcClient jdbc;
    private final JsonMapper json;

    public InsightRepository(JdbcClient jdbc, JsonMapper json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    public List<Card> stored(String tenantId, String contextId, String rule) {
        return jdbc.sql("SELECT i.*, false AS computed_stale, false AS acknowledged FROM insight i"
                        + " WHERE tenant_id = :tenant AND context_id = :context AND rule = :rule")
                .param("tenant", tenantId).param("context", contextId).param("rule", rule).query(this::map).list();
    }

    public void insert(Card c) {
        jdbc.sql("""
                INSERT INTO insight (id, tenant_id, context_id, boundary_code, rule, template_code, priority, score, text, figures, stale, computed_at)
                VALUES (:id, :tenant, :context, :boundary, :rule, :template, :priority, :score, :text, CAST(:figures AS jsonb), :stale, :at)
                """)
                .param("id", c.id()).param("tenant", c.tenantId()).param("context", c.contextId()).param("boundary", c.boundaryCode())
                .param("rule", c.rule()).param("template", c.templateCode()).param("priority", c.priority()).param("score", c.score())
                .param("text", c.text()).param("figures", Db.json(json, c.figures())).param("stale", c.stale())
                .param("at", Db.ts(c.computedAt())).update();
    }

    public void refresh(UUID id, String tenantId, boolean stale, Instant at) {
        jdbc.sql("UPDATE insight SET stale = :stale, computed_at = :at WHERE id = :id AND tenant_id = :tenant")
                .param("stale", stale).param("at", Db.ts(at)).param("id", id).param("tenant", tenantId).update();
    }

    public void delete(UUID id, String tenantId) {
        jdbc.sql("DELETE FROM insight WHERE id = :id AND tenant_id = :tenant").param("id", id).param("tenant", tenantId).update();
    }

    public Page<Card> search(Query q) {
        if (q.boundaryCodes().isEmpty() || q.templates().isEmpty()) {
            return new Page<>(List.of(), 0);
        }
        StringBuilder where = new StringBuilder(FROM);
        Map<String, Object> params = new HashMap<>(Map.of("tenant", q.tenantId(), "context", q.contextId(), "user", q.user(),
                "codes", q.boundaryCodes(), "templates", q.templates(), "freshFrom", Db.ts(q.freshFrom())));
        if (q.ids() != null) {
            where.append(" AND i.id IN (:ids)");
            params.put("ids", q.ids());
        }
        if (q.rules() != null && !q.rules().isEmpty()) {
            where.append(" AND i.rule IN (:rules)");
            params.put("rules", q.rules());
        }
        if (!q.includeAcknowledged()) where.append(" AND a.insight_id IS NULL");
        if (!q.includeStale()) where.append(" AND NOT ").append(STALE);
        long total = jdbc.sql("SELECT count(*)" + where).params(params).query(Long.class).single();
        List<Card> items = jdbc.sql("SELECT i.*, " + STALE + " AS computed_stale, a.insight_id IS NOT NULL AS acknowledged" + where
                        + " ORDER BY i.priority, i.score DESC, i.id LIMIT :limit OFFSET :offset")
                .params(params).param("limit", q.limit()).param("offset", q.offset()).query(this::map).list();
        return new Page<>(items, total);
    }

    public Optional<Place> placeOf(UUID id, String tenantId) {
        return jdbc.sql("SELECT context_id, boundary_code FROM insight WHERE id = :id AND tenant_id = :tenant")
                .param("id", id).param("tenant", tenantId).query((rs, row) -> new Place(rs.getString("context_id"), rs.getString("boundary_code"))).optional();
    }

    public void acknowledge(UUID id, UUID user, boolean mute, Instant at) {
        jdbc.sql("""
                INSERT INTO insight_ack (insight_id, user_uuid, muted, at) VALUES (:id, :user, :muted, :at)
                ON CONFLICT (insight_id, user_uuid) DO UPDATE SET muted = insight_ack.muted OR EXCLUDED.muted
                """)
                .param("id", id).param("user", user).param("muted", mute).param("at", Db.ts(at)).update();
    }

    private Card map(ResultSet rs, int row) throws SQLException {
        return new Card(Db.uuid(rs, "id"), rs.getString("tenant_id"), rs.getString("context_id"), rs.getString("boundary_code"),
                rs.getString("rule"), rs.getString("template_code"), rs.getInt("priority"), rs.getDouble("score"), rs.getString("text"),
                json.readValue(rs.getString("figures"), new TypeReference<Map<String, Object>>() { }),
                rs.getBoolean("stale") || rs.getBoolean("computed_stale"), Db.instant(rs, "computed_at"), rs.getBoolean("acknowledged"));
    }
}
