package org.egov.hcm.report.store;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

@Repository
public class NotificationRepository {

    private static final String MINE = "tenant_id = :tenant AND recipient_uuid = :recipient";

    public record NewNotification(
            String tenantId, UUID recipient, String eventType, String titleCode, String text,
            String objectType, UUID objectId, String eventKey, List<ChannelStatus> channels, Instant createdAt) {

        public NewNotification(String tenantId, UUID recipient, String eventType, String titleCode, String text,
                String objectType, UUID objectId, List<ChannelStatus> channels, Instant createdAt) {
            this(tenantId, recipient, eventType, titleCode, text, objectType, objectId, "", channels, createdAt);
        }
    }

    public record Notification(
            UUID id, String tenantId, UUID recipient, String eventType, String titleCode, String text,
            String objectType, UUID objectId, List<ChannelStatus> channels, Instant createdAt, Instant readAt) {
    }

    public record ChannelStatus(String channel, String status, String code) {
    }

    public record Query(
            String tenantId, UUID recipient, boolean unreadOnly, Instant since, List<String> eventTypes, int limit, int offset) {
    }

    public record Inserted(Notification notification, boolean created) {
    }

    private final JdbcClient jdbc;
    private final JsonMapper json;

    public NotificationRepository(JdbcClient jdbc, JsonMapper json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    public Inserted insertIfAbsent(NewNotification n) {
        int inserted = jdbc.sql("""
                INSERT INTO notification (id, tenant_id, recipient_uuid, event_type, title_code, text, object_type, object_id,
                    event_key, channels, created_at)
                VALUES (:id, :tenant, :recipient, :eventType, :titleCode, :text, :objectType, :objectId,
                    :eventKey, CAST(:channels AS jsonb), :createdAt)
                ON CONFLICT (tenant_id, recipient_uuid, event_type, object_type, object_id, event_key) DO NOTHING
                """)
                .param("id", UUID.randomUUID()).param("tenant", n.tenantId()).param("recipient", n.recipient())
                .param("eventType", n.eventType()).param("titleCode", n.titleCode()).param("text", n.text())
                .param("objectType", n.objectType()).param("objectId", n.objectId()).param("eventKey", n.eventKey())
                .param("channels", Db.json(json, n.channels() == null ? List.of() : n.channels()))
                .param("createdAt", Db.ts(n.createdAt()))
                .update();
        Notification stored = jdbc.sql("SELECT * FROM notification WHERE " + MINE
                        + " AND event_type = :eventType AND object_type = :objectType AND object_id = :objectId AND event_key = :eventKey")
                .param("tenant", n.tenantId()).param("recipient", n.recipient()).param("eventType", n.eventType())
                .param("objectType", n.objectType()).param("objectId", n.objectId()).param("eventKey", n.eventKey())
                .query(this::map).single();
        return new Inserted(stored, inserted == 1);
    }

    public Page<Notification> search(Query q) {
        StringBuilder where = new StringBuilder(MINE);
        Map<String, Object> params = new HashMap<>();
        params.put("tenant", q.tenantId());
        params.put("recipient", q.recipient());
        if (q.unreadOnly()) where.append(" AND read_at IS NULL");
        if (q.since() != null) {
            where.append(" AND created_at > :since");
            params.put("since", Db.ts(q.since()));
        }
        if (q.eventTypes() != null && !q.eventTypes().isEmpty()) {
            where.append(" AND event_type IN (:eventTypes)");
            params.put("eventTypes", q.eventTypes());
        }
        long total = jdbc.sql("SELECT count(*) FROM notification WHERE " + where).params(params).query(Long.class).single();
        List<Notification> items = jdbc.sql("SELECT * FROM notification WHERE " + where + " ORDER BY created_at DESC, id DESC LIMIT :limit OFFSET :offset")
                .params(params).param("limit", q.limit()).param("offset", q.offset()).query(this::map).list();
        return new Page<>(items, total);
    }

    public long unreadCount(String tenantId, UUID recipient) {
        return jdbc.sql("SELECT count(*) FROM notification WHERE " + MINE + " AND read_at IS NULL")
                .param("tenant", tenantId).param("recipient", recipient).query(Long.class).single();
    }

    public List<Notification> acknowledge(String tenantId, UUID recipient, Collection<UUID> ids, Instant now) {
        if (ids.isEmpty()) {
            return List.of();
        }
        jdbc.sql("UPDATE notification SET read_at = :now WHERE " + MINE + " AND id IN (:ids) AND read_at IS NULL")
                .param("tenant", tenantId).param("recipient", recipient).param("ids", ids).param("now", Db.ts(now)).update();
        return jdbc.sql("SELECT * FROM notification WHERE " + MINE + " AND id IN (:ids) ORDER BY created_at DESC, id DESC")
                .param("tenant", tenantId).param("recipient", recipient).param("ids", ids).query(this::map).list();
    }

    public boolean recordChannels(UUID id, String tenantId, List<ChannelStatus> channels) {
        return jdbc.sql("UPDATE notification SET channels = CAST(:channels AS jsonb) WHERE id = :id AND tenant_id = :tenant")
                .param("id", id).param("tenant", tenantId).param("channels", Db.json(json, channels)).update() == 1;
    }

    private Notification map(ResultSet rs, int row) throws SQLException {
        List<ChannelStatus> channels = json.readValue(rs.getString("channels"), new TypeReference<List<ChannelStatus>>() { });
        return new Notification(
                Db.uuid(rs, "id"), rs.getString("tenant_id"), Db.uuid(rs, "recipient_uuid"), rs.getString("event_type"),
                rs.getString("title_code"), rs.getString("text"), rs.getString("object_type"), Db.uuid(rs, "object_id"),
                channels, Db.instant(rs, "created_at"), Db.instant(rs, "read_at"));
    }
}
