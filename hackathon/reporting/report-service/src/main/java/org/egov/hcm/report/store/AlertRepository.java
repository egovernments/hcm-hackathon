package org.egov.hcm.report.store;

import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.egov.hcm.report.core.config.RoleAccess.HistoryVisibility;
import org.egov.hcm.report.model.ReportSpec;
import org.egov.hcm.report.store.ScheduleRepository.Area;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

@Repository
public class AlertRepository {

    public record Alert(UUID id, String tenantId, String contextId, UUID owner, String roleCode, String scopeKey, ReportSpec spec,
            String measure, String op, BigDecimal value, List<UUID> recipients, List<String> channels, String status, LocalDate endDate,
            List<String> crossed, long version, Instant lastCheckedAt, Instant lastFiredAt, String idempotencyKey, String requestHash,
            Instant createdAt) {
    }

    private final JdbcClient jdbc;
    private final JsonMapper json;

    public AlertRepository(JdbcClient jdbc, JsonMapper json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    public boolean insert(Alert a) {
        return jdbc.sql("""
                INSERT INTO alert (id, tenant_id, context_id, owner_uuid, role_code, scope_key, spec, measure, op, value, recipients, channels,
                    status, end_date, idempotency_key, request_hash, created_at)
                VALUES (:id, :tenant, :context, :owner, :role, :scopeKey, CAST(:spec AS jsonb), :measure, :op, :value,
                    CAST(:recipients AS jsonb), CAST(:channels AS jsonb), 'ACTIVE', :endDate, :key, :hash, :at)
                ON CONFLICT (tenant_id, owner_uuid, idempotency_key) DO NOTHING
                """)
                .param("id", a.id()).param("tenant", a.tenantId()).param("context", a.contextId()).param("owner", a.owner())
                .param("role", a.roleCode()).param("scopeKey", a.scopeKey()).param("spec", Db.json(json, a.spec()))
                .param("measure", a.measure()).param("op", a.op()).param("value", a.value())
                .param("recipients", Db.json(json, a.recipients())).param("channels", Db.json(json, a.channels()))
                .param("endDate", a.endDate()).param("key", a.idempotencyKey()).param("hash", a.requestHash())
                .param("at", Db.ts(a.createdAt())).update() == 1;
    }

    public Optional<Alert> findByKey(String tenantId, UUID owner, String key) {
        return jdbc.sql("SELECT * FROM alert WHERE tenant_id = :tenant AND owner_uuid = :owner AND idempotency_key = :key")
                .param("tenant", tenantId).param("owner", owner).param("key", key).query(this::map).optional();
    }

    public Optional<Alert> find(UUID id, String tenantId) {
        return jdbc.sql("SELECT * FROM alert WHERE id = :id AND tenant_id = :tenant").param("id", id).param("tenant", tenantId)
                .query(this::map).optional();
    }

    public List<Alert> active(String tenantId, String contextId) {
        return jdbc.sql("SELECT * FROM alert WHERE tenant_id = :tenant AND status = 'ACTIVE'"
                        + " AND (CAST(:context AS text) IS NULL OR context_id = :context) ORDER BY created_at, id")
                .param("tenant", tenantId).param("context", contextId).query(this::map).list();
    }

    public Page<Alert> search(String tenantId, UUID caller, List<Area> areas, Collection<String> statuses, boolean mine, int limit, int offset) {
        if (areas.isEmpty()) {
            return new Page<>(List.of(), 0);
        }
        Map<String, Object> params = new HashMap<>(Map.of("tenant", tenantId, "caller", caller));
        List<String> visible = new ArrayList<>();
        for (int i = 0; i < areas.size(); i++) {
            Area area = areas.get(i);
            visible.add("(context_id = :context" + i + " AND (owner_uuid = :caller OR (:shared" + i + " AND scope_key = :scopeKey" + i + ")))");
            params.put("context" + i, area.contextId());
            params.put("shared" + i, area.historyVisibility() == HistoryVisibility.SCOPE);
            params.put("scopeKey" + i, area.scopeKey());
        }
        StringBuilder where = new StringBuilder(" FROM alert WHERE tenant_id = :tenant AND (" + String.join(" OR ", visible) + ")");
        if (statuses != null && !statuses.isEmpty()) {
            where.append(" AND status IN (:statuses)");
            params.put("statuses", statuses);
        }
        if (mine) where.append(" AND owner_uuid = :caller");
        long total = jdbc.sql("SELECT count(*)" + where).params(params).query(Long.class).single();
        return new Page<>(jdbc.sql("SELECT *" + where + " ORDER BY created_at DESC, id DESC LIMIT :limit OFFSET :offset").params(params)
                .param("limit", limit).param("offset", offset).query(this::map).list(), total);
    }

    public boolean finish(UUID id, String tenantId, String status) {
        return jdbc.sql("UPDATE alert SET status = :status, version = version + 1 WHERE id = :id AND tenant_id = :tenant AND status = 'ACTIVE'")
                .param("status", status).param("id", id).param("tenant", tenantId).update() == 1;
    }

    public boolean checked(Alert a, List<String> crossed, LocalDate endDate, boolean fired, Instant at) {
        return jdbc.sql("UPDATE alert SET crossed = CAST(:crossed AS jsonb), end_date = :endDate, last_checked_at = :at,"
                        + " last_fired_at = CASE WHEN :fired THEN :at ELSE last_fired_at END, version = version + 1"
                        + " WHERE id = :id AND tenant_id = :tenant AND status = 'ACTIVE' AND version = :version")
                .param("crossed", Db.json(json, crossed)).param("endDate", endDate).param("at", Db.ts(at)).param("fired", fired)
                .param("id", a.id()).param("tenant", a.tenantId()).param("version", a.version()).update() == 1;
    }

    private Alert map(ResultSet rs, int row) throws SQLException {
        return new Alert(Db.uuid(rs, "id"), rs.getString("tenant_id"), rs.getString("context_id"), Db.uuid(rs, "owner_uuid"),
                rs.getString("role_code"), rs.getString("scope_key"), json.readValue(rs.getString("spec"), ReportSpec.class),
                rs.getString("measure"), rs.getString("op"), rs.getBigDecimal("value"),
                json.readValue(rs.getString("recipients"), new TypeReference<List<UUID>>() { }),
                json.readValue(rs.getString("channels"), new TypeReference<List<String>>() { }), rs.getString("status"),
                rs.getObject("end_date", LocalDate.class), json.readValue(rs.getString("crossed"), new TypeReference<List<String>>() { }),
                rs.getLong("version"), Db.instant(rs, "last_checked_at"), Db.instant(rs, "last_fired_at"),
                rs.getString("idempotency_key"), rs.getString("request_hash"), Db.instant(rs, "created_at"));
    }
}
