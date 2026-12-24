package org.egov.fieldwatch.api;

import io.swagger.v3.oas.annotations.media.Schema;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** Finds what changed since the last look, in the audit trail. Every change to a flag writes a row there. */
@Repository
public class FlagChanges {
    /** The message a dashboard gets. It holds no details: the dashboard loads the flag through the normal, protected call. */
    public record Message(long id, @Schema(allowableValues = {"created", "escalated", "updated"}) String change, String status, int rowVersion) {
        /** Two changes of one flag become one message. The newest status counts, and "created" says more than "updated". */
        Message then(Message newer) {
            String kind = change.equals("created") || newer.change.equals("updated") ? change : newer.change;
            return new Message(id, kind, newer.status, newer.rowVersion);
        }
    }

    record Change(long eventId, String areaPath, int level, Message message) {}

    private final JdbcClient db;
    /** Ids are handed out before a change is saved, so a lower id can appear after a higher one. This many are looked at again. */
    private final int lookBack;
    private final Set<Long> seen = new HashSet<>();
    private long newest;

    FlagChanges(JdbcClient db, @Value("${fieldwatch.live.look-back}") int lookBack) {
        this.db = db;
        this.lookBack = lookBack;
    }

    /** Forgets everything before now, so a dashboard that opens does not get old changes. */
    synchronized void startFromNow() {
        seen.clear();
        newest = db.sql("SELECT coalesce(max(id), 0) FROM flag_event").query(Long.class).single();
        next();
    }

    /** The changes since the last call, oldest first. */
    synchronized List<Change> next() {
        List<Change> fresh = db.sql("""
                SELECT e.id AS event_id, e.action, f.id, f.area_path, f.level, f.status, f.row_version
                FROM flag_event e JOIN flag f ON f.id = e.flag_id WHERE e.id > ? ORDER BY e.id""").param(newest - lookBack)
                .query((rs, n) -> new Change(rs.getLong("event_id"), rs.getString("area_path"), rs.getInt("level"),
                        new Message(rs.getLong("id"), kind(rs.getString("action")), rs.getString("status"), rs.getInt("row_version"))))
                .list().stream().filter(c -> seen.add(c.eventId())).toList();
        newest = fresh.stream().mapToLong(Change::eventId).reduce(newest, Math::max);
        long oldest = newest - lookBack;
        seen.removeIf(id -> id <= oldest);
        return fresh;
    }

    private static String kind(String action) {
        return switch (action) {
            case "RAISED" -> "created";
            case "ESCALATED" -> "escalated";
            default -> "updated";
        };
    }
}
