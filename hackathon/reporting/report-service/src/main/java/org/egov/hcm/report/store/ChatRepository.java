package org.egov.hcm.report.store;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.egov.hcm.report.model.ChatMessage;
import org.egov.hcm.report.model.ReportSpec;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import tools.jackson.databind.json.JsonMapper;

@Repository
public class ChatRepository {

    public record Session(UUID id, String tenantId, String contextId, UUID owner, String scopeKey, String locale, String timezone,
            String idempotencyKey, String requestHash, Instant createdAt, Instant lastActivityAt) {
    }

    public record Turn(UUID sessionId, String idempotencyKey, String requestHash, ChatMessage user, ChatMessage assistant, ReportSpec spec,
            String tool, String model, long inputTokens, long outputTokens, long latencyMs) {
    }

    private static final String SESSIONS = """
            SELECT s.*, GREATEST(s.created_at, (SELECT CAST(t.assistant_message ->> 'createdAt' AS timestamptz) FROM chat_turn t
                WHERE t.session_id = s.id ORDER BY t.seq DESC LIMIT 1)) AS last_activity_at
            FROM chat_session s
            """;

    private final JdbcClient jdbc;
    private final JsonMapper json;

    public ChatRepository(JdbcClient jdbc, JsonMapper json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    public Session insertOrGet(Session s) {
        jdbc.sql("""
                INSERT INTO chat_session (id, tenant_id, context_id, owner_uuid, scope_key, locale, timezone, idempotency_key, request_hash, created_at)
                VALUES (:id, :tenant, :context, :owner, :scopeKey, :locale, :timezone, :key, :hash, :at)
                ON CONFLICT (tenant_id, owner_uuid, idempotency_key) DO NOTHING
                """)
                .param("id", s.id()).param("tenant", s.tenantId()).param("context", s.contextId()).param("owner", s.owner())
                .param("scopeKey", s.scopeKey()).param("locale", s.locale()).param("timezone", s.timezone())
                .param("key", s.idempotencyKey()).param("hash", s.requestHash()).param("at", Db.ts(s.createdAt())).update();
        return jdbc.sql(SESSIONS + "WHERE tenant_id = :tenant AND owner_uuid = :owner AND idempotency_key = :key")
                .param("tenant", s.tenantId()).param("owner", s.owner()).param("key", s.idempotencyKey()).query(this::session).single();
    }

    public Optional<Session> find(UUID id, String tenantId, UUID owner) {
        return jdbc.sql(SESSIONS + "WHERE id = :id AND tenant_id = :tenant AND owner_uuid = :owner")
                .param("id", id).param("tenant", tenantId).param("owner", owner).query(this::session).optional();
    }

    /** How many chats this user has opened. */
    public int opened(String tenantId, UUID owner) {
        return jdbc.sql("SELECT count(*) FROM chat_session WHERE tenant_id = :tenant AND owner_uuid = :owner")
                .param("tenant", tenantId).param("owner", owner).query(Integer.class).single();
    }

    public boolean append(Turn t) {
        return jdbc.sql("""
                INSERT INTO chat_turn (session_id, idempotency_key, request_hash, user_message, assistant_message, spec, tool, model,
                    input_tokens, output_tokens, latency_ms)
                VALUES (:session, :key, :hash, CAST(:user AS jsonb), CAST(:assistant AS jsonb), CAST(:spec AS jsonb), :tool, :model,
                    :input, :output, :latency)
                ON CONFLICT (session_id, idempotency_key) DO NOTHING
                """)
                .param("session", t.sessionId()).param("key", t.idempotencyKey()).param("hash", t.requestHash())
                .param("user", json.valueToTree(t.user()).toString()).param("assistant", json.valueToTree(t.assistant()).toString())
                .param("spec", t.spec() == null ? null : json.valueToTree(t.spec()).toString()).param("tool", t.tool())
                .param("model", t.model()).param("input", t.inputTokens()).param("output", t.outputTokens())
                .param("latency", t.latencyMs()).update() == 1;
    }

    public Optional<Turn> turn(UUID sessionId, String key) {
        return jdbc.sql("SELECT * FROM chat_turn WHERE session_id = :session AND idempotency_key = :key")
                .param("session", sessionId).param("key", key).query(this::turn).optional();
    }

    public long turns(UUID sessionId) {
        return jdbc.sql("SELECT count(*) FROM chat_turn WHERE session_id = :session").param("session", sessionId).query(Long.class).single();
    }

    public List<Turn> recent(UUID sessionId, int limit) {
        return jdbc.sql("SELECT * FROM (SELECT * FROM chat_turn WHERE session_id = :session ORDER BY seq DESC LIMIT :limit) t ORDER BY seq")
                .param("session", sessionId).param("limit", limit).query(this::turn).list();
    }

    private Session session(ResultSet rs, int row) throws SQLException {
        return new Session(Db.uuid(rs, "id"), rs.getString("tenant_id"), rs.getString("context_id"), Db.uuid(rs, "owner_uuid"),
                rs.getString("scope_key"), rs.getString("locale"), rs.getString("timezone"), rs.getString("idempotency_key"),
                rs.getString("request_hash"), Db.instant(rs, "created_at"), Db.instant(rs, "last_activity_at"));
    }

    private Turn turn(ResultSet rs, int row) throws SQLException {
        String spec = rs.getString("spec");
        return new Turn(Db.uuid(rs, "session_id"), rs.getString("idempotency_key"), rs.getString("request_hash"),
                json.readValue(rs.getString("user_message"), ChatMessage.class), json.readValue(rs.getString("assistant_message"), ChatMessage.class),
                spec == null ? null : json.readValue(spec, ReportSpec.class), rs.getString("tool"), rs.getString("model"),
                rs.getLong("input_tokens"), rs.getLong("output_tokens"), rs.getLong("latency_ms"));
    }
}
