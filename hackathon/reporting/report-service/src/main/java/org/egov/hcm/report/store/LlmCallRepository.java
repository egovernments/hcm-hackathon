package org.egov.hcm.report.store;

import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
public class LlmCallRepository {

    public record Call(
            Instant createdAt, String tenantId, String contextId, UUID userUuid, String scopeKey, String task,
            UUID sessionId, String turnKey, int round, UUID runId, String modelRequested, String modelUsed, boolean fallback,
            long inputTokens, long outputTokens, long cacheReadTokens, long cacheWriteTokens, long costMicroUsd, String priceVersion,
            long latencyMs, String status, String errorCode, int systemChars, int toolsChars, int userChars) {
    }

    public record Query(String tenantId, String contextId, String scopeKey, String groupBy, UUID userUuid, Instant from, Instant to,
            int limit, int offset) {
    }

    public record Total(String key, long calls, long inputTokens, long outputTokens, long cacheReadTokens, long cacheWriteTokens,
            long costMicroUsd, long fallbackCalls, long failedCalls, long refusedCalls) {
    }

    private static final Map<String, String> GROUPS = Map.of(
            "USER", "CAST(user_uuid AS text)",
            "SESSION", "CAST(session_id AS text)",
            "DAY", "to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')",
            "MODEL", "coalesce(model_used, model_requested)",
            "TASK", "task");

    private final JdbcClient jdbc;

    public LlmCallRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public UUID append(Call c) {
        UUID id = UUID.randomUUID();
        jdbc.sql("""
                INSERT INTO llm_call (id, created_at, tenant_id, context_id, user_uuid, scope_key, task, session_id, turn_idempotency_key,
                    round, run_id, model_requested, model_used, fallback, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
                    cost_micro_usd, price_version, latency_ms, status, error_code, system_chars, tools_chars, user_chars)
                VALUES (:id, :at, :tenant, :context, :user, :scopeKey, :task, :session, :turnKey,
                    :round, :run, :requested, :used, :fallback, :input, :output, :cacheRead, :cacheWrite,
                    :cost, :priceVersion, :latency, :status, :error, :systemChars, :toolsChars, :userChars)
                """)
                .param("id", id).param("at", Db.ts(c.createdAt())).param("tenant", c.tenantId()).param("context", c.contextId())
                .param("user", c.userUuid()).param("scopeKey", c.scopeKey()).param("task", c.task()).param("session", c.sessionId())
                .param("turnKey", c.turnKey()).param("round", c.round()).param("run", c.runId())
                .param("requested", c.modelRequested()).param("used", c.modelUsed()).param("fallback", c.fallback())
                .param("input", c.inputTokens()).param("output", c.outputTokens()).param("cacheRead", c.cacheReadTokens())
                .param("cacheWrite", c.cacheWriteTokens()).param("cost", c.costMicroUsd()).param("priceVersion", c.priceVersion())
                .param("latency", c.latencyMs()).param("status", c.status()).param("error", c.errorCode())
                .param("systemChars", c.systemChars()).param("toolsChars", c.toolsChars()).param("userChars", c.userChars())
                .update();
        return id;
    }

    public long tokensSince(String tenantId, UUID userUuid, Instant from) {
        return jdbc.sql("""
                SELECT coalesce(sum(input_tokens + output_tokens + cache_read_tokens + cache_write_tokens), 0) FROM llm_call
                WHERE tenant_id = :tenant AND user_uuid = :user AND created_at >= :from
                """)
                .param("tenant", tenantId).param("user", userUuid).param("from", Db.ts(from)).query(Long.class).single();
    }

    public Page<Total> search(Query q) {
        String key = "coalesce(" + GROUPS.get(q.groupBy()) + ", '')";
        StringBuilder where = new StringBuilder("tenant_id = :tenant AND context_id = :context AND scope_key = :scopeKey");
        Map<String, Object> params = new HashMap<>();
        params.put("tenant", q.tenantId());
        params.put("context", q.contextId());
        params.put("scopeKey", q.scopeKey());
        if (q.userUuid() != null) {
            where.append(" AND user_uuid = :user");
            params.put("user", q.userUuid());
        }
        if (q.from() != null) {
            where.append(" AND created_at >= :from");
            params.put("from", Db.ts(q.from()));
        }
        if (q.to() != null) {
            where.append(" AND created_at < :to");
            params.put("to", Db.ts(q.to()));
        }
        long total = jdbc.sql("SELECT count(DISTINCT " + key + ") FROM llm_call WHERE " + where).params(params).query(Long.class).single();
        List<Total> items = jdbc.sql("SELECT " + key + " AS key, count(*) FILTER (WHERE status <> 'REFUSED_QUOTA') AS calls, sum(input_tokens) AS input, sum(output_tokens) AS output,"
                + " sum(cache_read_tokens) AS cache_read, sum(cache_write_tokens) AS cache_write, sum(cost_micro_usd) AS cost,"
                + " count(*) FILTER (WHERE fallback) AS fallbacks, count(*) FILTER (WHERE status = 'FAILED') AS failed,"
                + " count(*) FILTER (WHERE status = 'REFUSED_QUOTA') AS refused"
                + " FROM llm_call WHERE " + where + " GROUP BY 1 ORDER BY cost DESC, key LIMIT :limit OFFSET :offset")
                .params(params).param("limit", q.limit()).param("offset", q.offset())
                .query((rs, row) -> new Total(rs.getString("key"), rs.getLong("calls"), rs.getLong("input"), rs.getLong("output"),
                        rs.getLong("cache_read"), rs.getLong("cache_write"), rs.getLong("cost"), rs.getLong("fallbacks"), rs.getLong("failed"),
                        rs.getLong("refused")))
                .list();
        return new Page<>(items, total);
    }

    public long costSince(String tenantId, Instant from) {
        return jdbc.sql("SELECT coalesce(sum(cost_micro_usd), 0) FROM llm_call WHERE tenant_id = :tenant AND created_at >= :from")
                .param("tenant", tenantId).param("from", Db.ts(from)).query(Long.class).single();
    }
}
