package org.egov.hcm.report.store;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.egov.hcm.report.core.config.RoleAccess.HistoryVisibility;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

@Repository
public class ScheduleRepository {

    private static final String VISIBLE = "tenant_id = :tenant AND context_id = :context"
            + " AND (owner_uuid = :caller OR (:shared AND scope_key = :scopeKey))";
    private static final String BUMP = "version = version + 1, updated_at = now()";

    public record NewSchedule(
            String tenantId, String contextId, UUID owner, String roleCode, String scopeKey, String templateCode,
            JsonNode spec, String type, JsonNode parameters, String timezone, LocalDate endDate,
            List<UUID> recipients, List<String> channels, Instant nextRunAt,
            String idempotencyKey, String requestHash, Instant createdAt) {
    }

    public record Schedule(
            UUID id, String tenantId, String contextId, UUID owner, String roleCode, String scopeKey, String templateCode,
            JsonNode spec, String type, JsonNode parameters, String timezone, LocalDate endDate,
            LocalDate effectiveEndDate, String endReason, List<UUID> recipients, List<String> channels,
            String status, String statusReason, Instant nextRunAt, Instant lastRunAt, UUID lastRunId,
            String idempotencyKey, String requestHash, Instant createdAt, long version) {
    }

    public record Inserted(Schedule schedule, boolean created, boolean sameBody) {
    }

    public record Area(String contextId, String scopeKey, HistoryVisibility historyVisibility) {
    }

    public record Query(
            String tenantId, UUID caller, List<Area> areas, List<UUID> ids, List<String> statuses, boolean mine,
            int limit, int offset) {

        public Query {
            areas = List.copyOf(areas);
        }

        public Query(String tenantId, String contextId, UUID caller, String scopeKey, HistoryVisibility historyVisibility,
                List<UUID> ids, List<String> statuses, boolean mine, int limit, int offset) {
            this(tenantId, caller, List.of(new Area(contextId, scopeKey, historyVisibility)), ids, statuses, mine, limit, offset);
        }
    }

    private final JdbcClient jdbc;
    private final JsonMapper json;

    public ScheduleRepository(JdbcClient jdbc, JsonMapper json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    public Inserted insertOrGetExisting(NewSchedule n) {
        int inserted = jdbc.sql("""
                INSERT INTO report_schedule (id, tenant_id, context_id, owner_uuid, role_code, scope_key, template_code, spec,
                    type, parameters, timezone, end_date, recipients, channels, status, next_run_at,
                    idempotency_key, request_hash, created_at)
                VALUES (:id, :tenant, :context, :owner, :role, :scopeKey, :templateCode, CAST(:spec AS jsonb),
                    :type, CAST(:parameters AS jsonb), :timezone, :endDate, CAST(:recipients AS jsonb), CAST(:channels AS jsonb),
                    'ACTIVE', :nextRunAt, :key, :hash, :createdAt)
                ON CONFLICT (tenant_id, owner_uuid, idempotency_key) DO NOTHING
                """)
                .param("id", UUID.randomUUID()).param("tenant", n.tenantId()).param("context", n.contextId())
                .param("owner", n.owner()).param("role", n.roleCode()).param("scopeKey", n.scopeKey())
                .param("templateCode", n.templateCode()).param("spec", Db.json(json, n.spec()))
                .param("type", n.type()).param("parameters", Db.json(json, n.parameters()))
                .param("timezone", n.timezone()).param("endDate", n.endDate())
                .param("recipients", Db.json(json, n.recipients())).param("channels", Db.json(json, n.channels()))
                .param("nextRunAt", Db.ts(n.nextRunAt())).param("key", n.idempotencyKey()).param("hash", n.requestHash())
                .param("createdAt", Db.ts(n.createdAt()))
                .update();
        Schedule s = jdbc.sql("SELECT * FROM report_schedule WHERE tenant_id = :tenant AND owner_uuid = :owner AND idempotency_key = :key")
                .param("tenant", n.tenantId()).param("owner", n.owner()).param("key", n.idempotencyKey())
                .query(this::map).single();
        return new Inserted(s, inserted == 1, inserted == 1 || n.requestHash().equals(s.requestHash()));
    }

    public int releaseKey(String tenant, UUID owner, String idempotencyKey, Instant createdBefore) {
        return jdbc.sql("UPDATE report_schedule SET idempotency_key = NULL, request_hash = NULL, " + BUMP
                        + " WHERE tenant_id = :tenant AND owner_uuid = :owner AND idempotency_key = :key AND created_at < :before")
                .param("tenant", tenant).param("owner", owner).param("key", idempotencyKey).param("before", Db.ts(createdBefore))
                .update();
    }

    public Optional<Schedule> findByKey(String tenant, UUID owner, String idempotencyKey, Instant createdSince) {
        return jdbc.sql("SELECT * FROM report_schedule WHERE tenant_id = :tenant AND owner_uuid = :owner AND idempotency_key = :key"
                        + " AND created_at >= :since")
                .param("tenant", tenant).param("owner", owner).param("key", idempotencyKey).param("since", Db.ts(createdSince))
                .query(this::map).optional();
    }

    public Optional<Schedule> find(UUID id, String tenant) {
        return jdbc.sql("SELECT * FROM report_schedule WHERE id = :id AND tenant_id = :tenant")
                .param("id", id).param("tenant", tenant).query(this::map).optional();
    }

    public Optional<Schedule> findVisible(UUID id, String tenant, String contextId, UUID caller, String scopeKey, HistoryVisibility visibility) {
        return jdbc.sql("SELECT * FROM report_schedule WHERE id = :id AND " + VISIBLE)
                .param("id", id).param("tenant", tenant).param("context", contextId).param("caller", caller)
                .param("shared", visibility == HistoryVisibility.SCOPE).param("scopeKey", scopeKey)
                .query(this::map).optional();
    }

    public Page<Schedule> search(Query q) {
        if (q.areas().isEmpty()) {
            return new Page<>(List.of(), 0);
        }
        Map<String, Object> params = new HashMap<>();
        params.put("tenant", q.tenantId());
        params.put("caller", q.caller());
        List<String> areas = new ArrayList<>();
        for (int i = 0; i < q.areas().size(); i++) {
            Area area = q.areas().get(i);
            areas.add("(context_id = :context" + i + " AND (owner_uuid = :caller OR (:shared" + i + " AND scope_key = :scopeKey" + i + ")))");
            params.put("context" + i, area.contextId());
            params.put("shared" + i, area.historyVisibility() == HistoryVisibility.SCOPE);
            params.put("scopeKey" + i, area.scopeKey());
        }
        StringBuilder where = new StringBuilder("tenant_id = :tenant AND (" + String.join(" OR ", areas) + ")");
        if (q.ids() != null && !q.ids().isEmpty()) {
            where.append(" AND id IN (:ids)");
            params.put("ids", q.ids());
        }
        if (q.statuses() != null && !q.statuses().isEmpty()) {
            where.append(" AND status IN (:statuses)");
            params.put("statuses", q.statuses());
        }
        if (q.mine()) where.append(" AND owner_uuid = :caller");
        long total = jdbc.sql("SELECT count(*) FROM report_schedule WHERE " + where).params(params).query(Long.class).single();
        List<Schedule> items = jdbc.sql("SELECT * FROM report_schedule WHERE " + where + " ORDER BY created_at DESC, id DESC LIMIT :limit OFFSET :offset")
                .params(params).param("limit", q.limit()).param("offset", q.offset()).query(this::map).list();
        return new Page<>(items, total);
    }

    public boolean cancel(UUID id, String tenant) {
        return applied(jdbc.sql("UPDATE report_schedule SET status = 'CANCELLED', next_run_at = NULL, " + BUMP
                        + " WHERE id = :id AND tenant_id = :tenant AND status IN ('ACTIVE', 'SUSPENDED')")
                .param("id", id).param("tenant", tenant).update());
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public List<Schedule> findDue(Instant dueBefore, int limit) {
        return jdbc.sql("SELECT * FROM report_schedule WHERE status = 'ACTIVE' AND next_run_at < :dueBefore"
                        + " ORDER BY next_run_at, id LIMIT :limit FOR UPDATE SKIP LOCKED")
                .param("dueBefore", Db.ts(dueBefore)).param("limit", limit).query(this::map).list();
    }

    public boolean advance(UUID id, String tenant, Instant expectedNextRunAt, Instant newNextRunAt, UUID lastRunId, Instant lastRunAt) {
        return applied(jdbc.sql("UPDATE report_schedule SET next_run_at = :next, last_run_id = :runId, last_run_at = :lastAt, " + BUMP
                        + " WHERE id = :id AND tenant_id = :tenant AND status = 'ACTIVE' AND next_run_at = :expected")
                .param("id", id).param("tenant", tenant).param("expected", Db.ts(expectedNextRunAt)).param("next", Db.ts(newNextRunAt))
                .param("runId", lastRunId).param("lastAt", Db.ts(lastRunAt)).update());
    }

    public boolean setEffectiveEnd(UUID id, String tenant, LocalDate effectiveEndDate, String endReason) {
        return applied(jdbc.sql("UPDATE report_schedule SET effective_end_date = :date, end_reason = :reason, " + BUMP
                        + " WHERE id = :id AND tenant_id = :tenant AND status IN ('ACTIVE', 'SUSPENDED')")
                .param("id", id).param("tenant", tenant).param("date", effectiveEndDate).param("reason", endReason).update());
    }

    public boolean end(UUID id, String tenant, String endReason) {
        return applied(jdbc.sql("UPDATE report_schedule SET status = 'ENDED', next_run_at = NULL, end_reason = COALESCE(:reason, end_reason), " + BUMP
                        + " WHERE id = :id AND tenant_id = :tenant AND status IN ('ACTIVE', 'SUSPENDED')")
                .param("id", id).param("tenant", tenant).param("reason", endReason).update());
    }

    public boolean suspend(UUID id, String tenant, String reasonCode) {
        return applied(jdbc.sql("UPDATE report_schedule SET status = 'SUSPENDED', status_reason = :reason, " + BUMP
                        + " WHERE id = :id AND tenant_id = :tenant AND status = 'ACTIVE'")
                .param("id", id).param("tenant", tenant).param("reason", reasonCode).update());
    }

    private static boolean applied(int rows) {
        return rows == 1;
    }

    private Schedule map(ResultSet rs, int row) throws SQLException {
        List<UUID> recipients = json.readValue(rs.getString("recipients"), new TypeReference<List<UUID>>() { });
        List<String> channels = json.readValue(rs.getString("channels"), new TypeReference<List<String>>() { });
        return new Schedule(
                Db.uuid(rs, "id"), rs.getString("tenant_id"), rs.getString("context_id"), Db.uuid(rs, "owner_uuid"),
                rs.getString("role_code"), rs.getString("scope_key"), rs.getString("template_code"),
                Db.tree(json, rs, "spec"), rs.getString("type"), Db.tree(json, rs, "parameters"), rs.getString("timezone"),
                rs.getObject("end_date", LocalDate.class), rs.getObject("effective_end_date", LocalDate.class),
                rs.getString("end_reason"), recipients, channels, rs.getString("status"), rs.getString("status_reason"),
                Db.instant(rs, "next_run_at"), Db.instant(rs, "last_run_at"), Db.uuid(rs, "last_run_id"),
                rs.getString("idempotency_key"), rs.getString("request_hash"), Db.instant(rs, "created_at"), rs.getLong("version"));
    }
}
