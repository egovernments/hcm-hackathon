package org.egov.hcm.report.store;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.egov.hcm.report.core.config.RoleAccess.HistoryVisibility;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

@Repository
public class RunRepository {

    private static final int REASON_MAX = 500;
    private static final String MINE = "owner_uuid = :caller";
    private static final String MINE_OR_SHARED = "(owner_uuid = :caller OR id IN (:sharedIds))";
    private static final String VISIBLE = visible(MINE);
    private static final String OWN = "tenant_id = :tenant AND owner_uuid = :caller";
    private static final String HELD = " WHERE id = :id AND tenant_id = :tenant AND attempt_id IS NOT DISTINCT FROM CAST(:attempt AS uuid)";
    private static final String RUNNING = HELD + " AND status = 'RUNNING'";
    private static final String BUMP = "version = version + 1, updated_at = now()";

    public record StoredFile(int part, String fileName, String contentType, Long rows, Integer sheets, Double sizeMb, String storeRef) {
    }

    public record NewRun(
            String tenantId, String contextId, String scopeKey, UUID owner, String roleCode,
            String templateCode, Integer templateVersion, JsonNode spec,
            String trigger, UUID scheduleId, Instant dueAt,
            String format, String locale, String timezone, boolean isPrivate, boolean acknowledgedLarge,
            Long estimatedRows, JsonNode filePlan, String idempotencyKey, String requestHash, Instant createdAt) {
    }

    public record Run(
            UUID id, String tenantId, String contextId, String scopeKey, UUID owner, String roleCode,
            String templateCode, Integer templateVersion, JsonNode spec,
            String trigger, UUID scheduleId, Instant dueAt,
            String format, String locale, String timezone, boolean isPrivate, boolean acknowledgedLarge,
            Long estimatedRows, Long writtenRows, JsonNode filePlan,
            String status, String stage, String workflowRunId,
            List<StoredFile> files, JsonNode summary,
            String failureCode, String failureReason, Boolean retryable, boolean cancelRequested,
            String idempotencyKey, String requestHash,
            Instant createdAt, Instant startedAt, Instant finishedAt, Instant updatedAt, long version, UUID attempt) {
    }

    public record Inserted(Run run, boolean created, boolean sameBody) {
    }

    public record Query(
            String tenantId, String contextId, UUID caller, String scopeKey, HistoryVisibility historyVisibility,
            List<UUID> ids, List<String> statuses, String templateCode, UUID scheduleId, boolean mine,
            Instant createdFrom, Instant createdTo, int limit, int offset, List<UUID> sharedIds) {
    }

    public record Campaign(String tenantId, String contextId) {
    }

    public record Usage(String templateCode, int runs) {
    }

    private final JdbcClient jdbc;
    private final JsonMapper json;

    public RunRepository(JdbcClient jdbc, JsonMapper json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    public Inserted insertOrGetExisting(NewRun n) {
        UUID id = UUID.randomUUID();
        int inserted = jdbc.sql("""
                INSERT INTO report_run (id, tenant_id, context_id, scope_key, owner_uuid, role_code,
                    template_code, template_version, spec, trigger_type, schedule_id, due_at,
                    format, locale, timezone, private, acknowledged_large, estimated_rows, file_plan,
                    status, idempotency_key, request_hash, created_at)
                VALUES (:id, :tenant, :context, :scopeKey, :owner, :role,
                    :templateCode, :templateVersion, CAST(:spec AS jsonb), :trigger, :scheduleId, :dueAt,
                    :format, :locale, :timezone, :isPrivate, :ackLarge, :estimated, CAST(:filePlan AS jsonb),
                    'QUEUED', :key, :hash, :createdAt)
                ON CONFLICT DO NOTHING
                """)
                .param("id", id).param("tenant", n.tenantId()).param("context", n.contextId())
                .param("scopeKey", n.scopeKey()).param("owner", n.owner()).param("role", n.roleCode())
                .param("templateCode", n.templateCode()).param("templateVersion", n.templateVersion())
                .param("spec", Db.json(json, n.spec())).param("trigger", n.trigger())
                .param("scheduleId", n.scheduleId()).param("dueAt", Db.ts(n.dueAt()))
                .param("format", n.format()).param("locale", n.locale()).param("timezone", n.timezone())
                .param("isPrivate", n.isPrivate()).param("ackLarge", n.acknowledgedLarge())
                .param("estimated", n.estimatedRows()).param("filePlan", Db.json(json, n.filePlan()))
                .param("key", n.idempotencyKey()).param("hash", n.requestHash())
                .param("createdAt", Db.ts(n.createdAt()))
                .update();
        if (inserted == 1) {
            return new Inserted(findForExecution(id, n.tenantId()).orElseThrow(), true, true);
        }
        Run existing = existing(n);
        return new Inserted(existing, false, n.requestHash() == null || n.requestHash().equals(existing.requestHash()));
    }

    private Run existing(NewRun n) {
        if (n.idempotencyKey() != null) {
            Optional<Run> byKey = findByKey(n.tenantId(), n.owner(), n.idempotencyKey());
            if (byKey.isPresent()) return byKey.get();
        }
        return jdbc.sql("SELECT * FROM report_run WHERE schedule_id = :scheduleId AND due_at = :dueAt")
                .param("scheduleId", n.scheduleId()).param("dueAt", Db.ts(n.dueAt()))
                .query(this::map).single();
    }

    public Optional<Run> findByKey(String tenant, UUID owner, String idempotencyKey) {
        return jdbc.sql("SELECT * FROM report_run WHERE tenant_id = :tenant AND owner_uuid = :owner AND idempotency_key = :key")
                .param("tenant", tenant).param("owner", owner).param("key", idempotencyKey)
                .query(this::map).optional();
    }

    public Optional<Run> findVisible(UUID id, String tenant, String contextId, UUID caller, String scopeKey, HistoryVisibility visibility) {
        return jdbc.sql("SELECT * FROM report_run WHERE id = :id AND " + VISIBLE)
                .param("id", id).param("tenant", tenant).param("context", contextId).param("caller", caller)
                .param("shared", visibility == HistoryVisibility.SCOPE).param("scopeKey", scopeKey)
                .query(this::map).optional();
    }

    private static String visible(String mine) {
        return "tenant_id = :tenant AND context_id = :context AND (" + mine + " OR (:shared AND scope_key = :scopeKey AND NOT private))";
    }

    public List<Run> sharedWith(String tenant, String contextId, UUID recipient) {
        return jdbc.sql("SELECT * FROM report_run WHERE tenant_id = :tenant AND context_id = :context AND id IN "
                        + "(SELECT run_id FROM report_share WHERE tenant_id = :tenant AND recipient_uuid = :recipient)")
                .param("tenant", tenant).param("context", contextId).param("recipient", recipient).query(this::map).list();
    }

    public Optional<Run> findForExecution(UUID id, String tenant) {
        return jdbc.sql("SELECT * FROM report_run WHERE id = :id AND tenant_id = :tenant")
                .param("id", id).param("tenant", tenant).query(this::map).optional();
    }

    public List<Run> findQueuedLongerThan(long seconds, int limit) {
        return jdbc.sql("SELECT * FROM report_run WHERE status = 'QUEUED' "
                        + "AND updated_at < now() - make_interval(secs => CAST(:seconds AS double precision)) ORDER BY updated_at, id LIMIT :limit")
                .param("seconds", seconds).param("limit", limit).query(this::map).list();
    }

    public List<Campaign> reportedCampaigns() {
        return jdbc.sql("SELECT DISTINCT tenant_id, context_id FROM report_run WHERE status = 'COMPLETED' ORDER BY tenant_id, context_id")
                .query((rs, row) -> new Campaign(rs.getString("tenant_id"), rs.getString("context_id"))).list();
    }

    public Page<Run> search(Query q) {
        boolean withShared = q.contextId() != null && q.sharedIds() != null && !q.sharedIds().isEmpty();
        String mine = withShared ? MINE_OR_SHARED : MINE;
        StringBuilder where = new StringBuilder(q.contextId() == null ? OWN : visible(mine));
        Map<String, Object> params = new HashMap<>();
        if (withShared) params.put("sharedIds", q.sharedIds());
        params.put("tenant", q.tenantId());
        params.put("context", q.contextId());
        params.put("caller", q.caller());
        params.put("shared", q.historyVisibility() == HistoryVisibility.SCOPE);
        params.put("scopeKey", q.scopeKey());
        if (q.ids() != null && !q.ids().isEmpty()) {
            where.append(" AND id IN (:ids)");
            params.put("ids", q.ids());
        }
        if (q.statuses() != null && !q.statuses().isEmpty()) {
            where.append(" AND status IN (:statuses)");
            params.put("statuses", q.statuses());
        }
        if (q.templateCode() != null) {
            where.append(" AND template_code = :templateCode");
            params.put("templateCode", q.templateCode());
        }
        if (q.scheduleId() != null) {
            where.append(" AND schedule_id = :scheduleId");
            params.put("scheduleId", q.scheduleId());
        }
        if (q.mine()) where.append(" AND ").append(mine);
        if (q.createdFrom() != null) {
            where.append(" AND created_at >= :createdFrom");
            params.put("createdFrom", Db.ts(q.createdFrom()));
        }
        if (q.createdTo() != null) {
            where.append(" AND created_at <= :createdTo");
            params.put("createdTo", Db.ts(q.createdTo()));
        }
        long total = jdbc.sql("SELECT count(*) FROM report_run WHERE " + where).params(params).query(Long.class).single();
        List<Run> items = jdbc.sql("SELECT * FROM report_run WHERE " + where + " ORDER BY created_at DESC, id DESC LIMIT :limit OFFSET :offset").params(params)
                .param("limit", q.limit()).param("offset", q.offset()).query(this::map).list();
        return new Page<>(items, total);
    }

    public List<Usage> usageOfSameAreas(String tenant, String contextId, String scopeKey, List<String> templates, Integer hours,
            int minUsers, int limit) {
        return usage("split_part(scope_key, '|', 4) = split_part(:scopeKey, '|', 4)",
                Map.of("tenant", tenant, "context", contextId, "scopeKey", scopeKey), templates, hours, minUsers, limit);
    }

    public List<Usage> usageOfSameRole(String tenant, String contextId, String scopeKey, UUID caller, List<String> templates, Integer hours,
            int minUsers, int limit) {
        return usage("scope_key = :scopeKey AND owner_uuid <> :caller",
                Map.of("tenant", tenant, "context", contextId, "scopeKey", scopeKey, "caller", caller), templates, hours, minUsers, limit);
    }

    // now(), not the service clock: created_at is real time even when a demo moves the clock.
    private List<Usage> usage(String who, Map<String, ?> params, List<String> templates, Integer hours, int minUsers, int limit) {
        if (templates.isEmpty()) return List.of();
        return jdbc.sql("SELECT template_code, count(*) AS runs FROM report_run WHERE tenant_id = :tenant AND context_id = :context"
                        + " AND NOT private AND trigger_type = 'USER' AND template_code IN (:templates) AND " + who
                        + (hours == null ? "" : " AND created_at >= now() - make_interval(hours => :hours)")
                        + " GROUP BY template_code HAVING count(DISTINCT owner_uuid) >= :minUsers"
                        + " ORDER BY runs DESC, template_code LIMIT :limit")
                .params(params).param("templates", templates).param("hours", hours).param("minUsers", minUsers).param("limit", limit)
                .query((rs, row) -> new Usage(rs.getString("template_code"), rs.getInt("runs"))).list();
    }

    public Optional<UUID> claim(UUID id, String tenant, String workflowRunId, Instant at, long leaseSeconds) {
        UUID attempt = UUID.randomUUID();
        boolean claimed = applied(jdbc.sql("UPDATE report_run SET status = 'RUNNING', attempt_id = :attempt, stage = NULL, files = '[]'::jsonb, written_rows = NULL, started_at = :at, "
                        + "workflow_run_id = COALESCE(:wf, workflow_run_id), " + BUMP
                        + " WHERE id = :id AND tenant_id = :tenant AND (status = 'QUEUED' OR "
                        + "(status = 'RUNNING' AND updated_at < now() - make_interval(secs => CAST(:lease AS double precision))))")
                .param("id", id).param("attempt", attempt).param("tenant", tenant).param("wf", workflowRunId).param("at", Db.ts(at))
                .param("lease", leaseSeconds).update());
        return claimed ? Optional.of(attempt) : Optional.empty();
    }

    public boolean takeQueuedCheck(UUID id, String tenant, long afterSeconds) {
        return applied(jdbc.sql("UPDATE report_run SET " + BUMP + " WHERE id = :id AND tenant_id = :tenant AND status = 'QUEUED' "
                        + "AND updated_at < now() - make_interval(secs => CAST(:after AS double precision))")
                .param("id", id).param("tenant", tenant).param("after", afterSeconds).update());
    }

    public boolean heartbeat(UUID id, String tenant, UUID attempt) {
        return applied(jdbc.sql("UPDATE report_run SET " + BUMP + RUNNING)
                .param("id", id).param("tenant", tenant).param("attempt", attempt).update());
    }

    public boolean setStage(UUID id, String tenant, UUID attempt, String stage) {
        return applied(jdbc.sql("UPDATE report_run SET stage = :stage, " + BUMP + RUNNING)
                .param("id", id).param("tenant", tenant).param("attempt", attempt).param("stage", stage).update());
    }

    public boolean complete(UUID id, String tenant, UUID attempt, List<StoredFile> files, long writtenRows, JsonNode summary, Instant at) {
        return applied(jdbc.sql("UPDATE report_run SET status = 'COMPLETED', stage = NULL, files = CAST(:files AS jsonb), written_rows = :rows, "
                        + "summary = CAST(:summary AS jsonb), finished_at = :at, " + BUMP
                        + RUNNING)
                .param("id", id).param("tenant", tenant).param("attempt", attempt).param("files", Db.json(json, files))
                .param("rows", writtenRows).param("summary", Db.json(json, summary)).param("at", Db.ts(at)).update());
    }

    public boolean fail(UUID id, String tenant, UUID attempt, String code, String reason, boolean retryable, Instant at) {
        String bounded = reason == null || reason.length() <= REASON_MAX ? reason : reason.substring(0, REASON_MAX);
        return applied(jdbc.sql("UPDATE report_run SET status = 'FAILED', stage = NULL, failure_code = :code, failure_reason = :reason, retryable = :retryable, "
                        + "finished_at = :at, " + BUMP + HELD + " AND status IN ('QUEUED', 'RUNNING')")
                .param("id", id).param("tenant", tenant).param("attempt", attempt).param("code", code).param("reason", bounded)
                .param("retryable", retryable).param("at", Db.ts(at)).update());
    }

    public boolean requestCancel(UUID id, String tenant, Instant at) {
        return applied(jdbc.sql("UPDATE report_run SET cancel_requested = true, "
                        + "finished_at = CASE WHEN status = 'QUEUED' THEN :at ELSE finished_at END, "
                        + "status = CASE WHEN status = 'QUEUED' THEN 'CANCELLED' ELSE status END, " + BUMP
                        + " WHERE id = :id AND tenant_id = :tenant AND status IN ('QUEUED', 'RUNNING')")
                .param("id", id).param("tenant", tenant).param("at", Db.ts(at)).update());
    }

    public boolean markCancelled(UUID id, String tenant, UUID attempt, Instant at) {
        return applied(jdbc.sql("UPDATE report_run SET status = 'CANCELLED', stage = NULL, finished_at = :at, " + BUMP
                        + RUNNING + " AND cancel_requested")
                .param("id", id).param("tenant", tenant).param("attempt", attempt).param("at", Db.ts(at)).update());
    }

    private static boolean applied(int rows) {
        return rows == 1;
    }

    private Run map(ResultSet rs, int row) throws SQLException {
        String files = rs.getString("files");
        List<StoredFile> parsed = json.readValue(files, new TypeReference<List<StoredFile>>() { });
        return new Run(
                Db.uuid(rs, "id"), rs.getString("tenant_id"), rs.getString("context_id"), rs.getString("scope_key"),
                Db.uuid(rs, "owner_uuid"), rs.getString("role_code"),
                rs.getString("template_code"), Db.intOrNull(rs, "template_version"), Db.tree(json, rs, "spec"),
                rs.getString("trigger_type"), Db.uuid(rs, "schedule_id"), Db.instant(rs, "due_at"),
                rs.getString("format"), rs.getString("locale"), rs.getString("timezone"),
                rs.getBoolean("private"), rs.getBoolean("acknowledged_large"),
                Db.longOrNull(rs, "estimated_rows"), Db.longOrNull(rs, "written_rows"), Db.tree(json, rs, "file_plan"),
                rs.getString("status"), rs.getString("stage"), rs.getString("workflow_run_id"),
                new ArrayList<>(parsed), Db.tree(json, rs, "summary"),
                rs.getString("failure_code"), rs.getString("failure_reason"), Db.boolOrNull(rs, "retryable"),
                rs.getBoolean("cancel_requested"), rs.getString("idempotency_key"), rs.getString("request_hash"),
                Db.instant(rs, "created_at"), Db.instant(rs, "started_at"), Db.instant(rs, "finished_at"),
                Db.instant(rs, "updated_at"), rs.getLong("version"), Db.uuid(rs, "attempt_id"));
    }
}
