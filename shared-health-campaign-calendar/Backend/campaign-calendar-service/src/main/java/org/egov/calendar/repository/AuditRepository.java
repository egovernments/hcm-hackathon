package org.egov.calendar.repository;

import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Repository;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/** The audit log: one row per change to a calendar record. It holds no personal data. */
@Repository
@RequiredArgsConstructor
public class AuditRepository {

    private final JdbcTemplate jdbcTemplate;

    /** One change, ready to save. {@code changesJson} is the JSON of the changed fields. */
    public record AuditRow(String entityType, String entityId, String action, String changesJson, String actorKind,
                           UUID actorUserId, String sourceSystem, String requestMsgId, String scope, long time) {
    }

    /** A saved change, as read back. */
    public record StoredAuditRow(long id, String entityType, String entityId, String action, String changesJson,
                                 String actorKind, UUID actorUserId, String sourceSystem, String requestMsgId,
                                 String scope, long time) {
    }

    /** What to look for; every part is optional. {@code entityIds} matches any of the ids given. */
    public record Filter(String entityType, List<String> entityIds, String scope, List<String> actions, Long fromTime,
                         Long toTime) {
    }

    private static final String COLUMNS = "id, entity_type, entity_id, action, changes::text AS changes, actor_kind, "
            + "actor_user_id, source_system, request_msg_id, scope, created_time";

    private static final RowMapper<StoredAuditRow> ROW = (rs, i) -> new StoredAuditRow(rs.getLong("id"),
            rs.getString("entity_type"), rs.getString("entity_id"), rs.getString("action"), rs.getString("changes"),
            rs.getString("actor_kind"), rs.getObject("actor_user_id", UUID.class), rs.getString("source_system"),
            rs.getString("request_msg_id"), rs.getString("scope"), rs.getLong("created_time"));

    /** Saves the rows in the caller's transaction. */
    public void insert(List<AuditRow> rows) {
        if (rows.isEmpty()) {
            return;
        }
        jdbcTemplate.batchUpdate(
                "INSERT INTO calendar_audit_log (entity_type, entity_id, action, changes, actor_kind, actor_user_id, "
                        + "source_system, request_msg_id, scope, created_time) VALUES (?, ?, ?, ?::jsonb, ?, ?, ?, ?, ?, ?)",
                rows.stream().map(r -> new Object[]{r.entityType(), r.entityId(), r.action(),
                        r.changesJson() == null ? "{}" : r.changesJson(), r.actorKind(), r.actorUserId(),
                        r.sourceSystem(), r.requestMsgId(), r.scope(), r.time()}).toList());
    }

    /** Matching rows, newest first. */
    public List<StoredAuditRow> search(Filter filter, int limit, int offset) {
        List<Object> args = new ArrayList<>();
        String sql = "SELECT " + COLUMNS + " FROM calendar_audit_log " + where(filter, args)
                + " ORDER BY created_time DESC, id DESC LIMIT ? OFFSET ?";
        args.add(limit);
        args.add(offset);
        return jdbcTemplate.query(sql, SqlArray.binder(args), ROW);
    }

    public long count(Filter filter) {
        List<Object> args = new ArrayList<>();
        List<Long> n = jdbcTemplate.query("SELECT count(*) FROM calendar_audit_log " + where(filter, args),
                SqlArray.binder(args), (rs, i) -> rs.getLong(1));
        return n.isEmpty() ? 0 : n.get(0);
    }

    private static String where(Filter f, List<Object> args) {
        StringBuilder where = new StringBuilder("WHERE TRUE");
        if (f.entityType() != null) {
            where.append(" AND entity_type = ?");
            args.add(f.entityType());
        }
        if (f.entityIds() != null) {
            where.append(" AND entity_id = ANY(?)");
            args.add(SqlArray.ofText(f.entityIds()));
        }
        if (f.scope() != null) {
            where.append(" AND scope = ?");
            args.add(f.scope());
        }
        if (f.actions() != null && !f.actions().isEmpty()) {
            where.append(" AND action = ANY(?)");
            args.add(SqlArray.ofText(f.actions()));
        }
        if (f.fromTime() != null) {
            where.append(" AND created_time >= ?");
            args.add(f.fromTime());
        }
        if (f.toTime() != null) {
            where.append(" AND created_time <= ?");
            args.add(f.toTime());
        }
        return where.toString();
    }
}
