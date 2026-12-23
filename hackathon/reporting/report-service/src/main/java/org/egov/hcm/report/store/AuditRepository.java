package org.egov.hcm.report.store;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

@Repository
public class AuditRepository {

    public record NewEvent(
            Instant at, String tenantId, String contextId, UUID actor, String roleCode,
            String action, String objectType, String objectId, String scopeKey,
            String outcome, String reasonCode, List<UUID> recipients, JsonNode detail, String correlationId) {
    }

    public record Event(
            UUID id, Instant at, String tenantId, String contextId, UUID actor, String roleCode,
            String action, String objectType, String objectId, String scopeKey,
            String outcome, String reasonCode, List<UUID> recipients, JsonNode detail, String correlationId) {
    }

    public record Query(
            String tenantId, String contextId, String scopeKey, UUID actor, List<String> actions, String objectId,
            Instant from, Instant to, int limit, int offset) {
    }

    private final JdbcClient jdbc;
    private final JsonMapper json;

    public AuditRepository(JdbcClient jdbc, JsonMapper json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    public UUID append(NewEvent e) {
        UUID id = UUID.randomUUID();
        jdbc.sql("""
                INSERT INTO audit_event (id, at, tenant_id, context_id, actor_uuid, role_code, action, object_type, object_id,
                    scope_key, outcome, reason_code, recipients, detail, correlation_id)
                VALUES (:id, :at, :tenant, :context, :actor, :role, :action, :objectType, :objectId,
                    :scopeKey, :outcome, :reason, CAST(:recipients AS jsonb), CAST(:detail AS jsonb), :correlation)
                """)
                .param("id", id).param("at", Db.ts(e.at())).param("tenant", e.tenantId()).param("context", e.contextId())
                .param("actor", e.actor()).param("role", e.roleCode()).param("action", e.action())
                .param("objectType", e.objectType()).param("objectId", e.objectId()).param("scopeKey", e.scopeKey())
                .param("outcome", e.outcome()).param("reason", e.reasonCode())
                .param("recipients", json.writeValueAsString(e.recipients() == null ? List.of() : e.recipients()))
                .param("detail", json.writeValueAsString(e.detail() == null ? json.createObjectNode() : e.detail()))
                .param("correlation", e.correlationId())
                .update();
        return id;
    }

    public Page<Event> search(Query q) {
        StringBuilder where = new StringBuilder("tenant_id = :tenant AND context_id = :context AND scope_key = :scopeKey");
        Map<String, Object> params = new HashMap<>();
        params.put("tenant", q.tenantId());
        params.put("context", q.contextId());
        params.put("scopeKey", q.scopeKey());
        if (q.actor() != null) {
            where.append(" AND actor_uuid = :actor");
            params.put("actor", q.actor());
        }
        if (q.actions() != null && !q.actions().isEmpty()) {
            where.append(" AND action IN (:actions)");
            params.put("actions", q.actions());
        }
        if (q.objectId() != null) {
            where.append(" AND object_id = :objectId");
            params.put("objectId", q.objectId());
        }
        if (q.from() != null) {
            where.append(" AND at >= :from");
            params.put("from", Db.ts(q.from()));
        }
        if (q.to() != null) {
            where.append(" AND at <= :to");
            params.put("to", Db.ts(q.to()));
        }
        long total = jdbc.sql("SELECT count(*) FROM audit_event WHERE " + where).params(params).query(Long.class).single();
        List<Event> items = jdbc.sql("SELECT * FROM audit_event WHERE " + where + " ORDER BY at DESC, id DESC LIMIT :limit OFFSET :offset")
                .params(params).param("limit", q.limit()).param("offset", q.offset()).query(this::map).list();
        return new Page<>(items, total);
    }

    private Event map(ResultSet rs, int row) throws SQLException {
        List<UUID> recipients = json.readValue(rs.getString("recipients"), new TypeReference<List<UUID>>() { });
        return new Event(
                Db.uuid(rs, "id"), Db.instant(rs, "at"), rs.getString("tenant_id"), rs.getString("context_id"),
                Db.uuid(rs, "actor_uuid"), rs.getString("role_code"), rs.getString("action"),
                rs.getString("object_type"), rs.getString("object_id"), rs.getString("scope_key"),
                rs.getString("outcome"), rs.getString("reason_code"), recipients, Db.tree(json, rs, "detail"),
                rs.getString("correlation_id"));
    }
}
