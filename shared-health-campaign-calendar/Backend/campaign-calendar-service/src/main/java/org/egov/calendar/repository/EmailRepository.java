package org.egov.calendar.repository;

import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Repository;

import java.util.Collection;
import java.util.List;
import java.util.UUID;

/** The email outbox and the log of what each person was already told. */
@Repository
@RequiredArgsConstructor
public class EmailRepository {

    private final JdbcTemplate jdbcTemplate;

    public record Email(long id, String kind, String recipient, String subject, String body, String attachmentName,
                        String attachment, String unsubscribeUrl, String status, int attempts, String lastError,
                        long createdTime, Long sentTime, String scope, String replyTo) {
    }

    private static final RowMapper<Email> ROW = (rs, i) -> new Email(rs.getLong("id"), rs.getString("kind"),
            rs.getString("recipient"), rs.getString("subject"), rs.getString("body"), rs.getString("attachment_name"),
            rs.getString("attachment"), rs.getString("unsubscribe_url"), rs.getString("status"), rs.getInt("attempts"),
            rs.getString("last_error"), rs.getLong("created_time"),
            rs.getObject("sent_time") == null ? null : rs.getLong("sent_time"), rs.getString("scope"),
            rs.getString("reply_to"));

    public void add(String kind, String recipient, String subject, String body, String attachmentName, String attachment,
                    String unsubscribeUrl, String status, String scope, long now) {
        add(kind, recipient, subject, body, attachmentName, attachment, unsubscribeUrl, status, scope, now, null);
    }

    /** @param replyTo who gets the answer, or null for the calendar's own address */
    public void add(String kind, String recipient, String subject, String body, String attachmentName, String attachment,
                    String unsubscribeUrl, String status, String scope, long now, String replyTo) {
        jdbcTemplate.update("INSERT INTO calendar_email (kind, recipient, subject, body, attachment_name, attachment, "
                        + "unsubscribe_url, status, scope, next_attempt_time, created_time, reply_to) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                kind, recipient, subject, body, attachmentName, attachment, unsubscribeUrl, status, scope, now, now, replyTo);
    }

    /** Pending emails that are due, locked for this sender (others skip them). Call in a transaction. */
    public List<Email> lockDue(long now, int limit) {
        return jdbcTemplate.query("SELECT * FROM calendar_email WHERE status = 'PENDING' AND next_attempt_time <= ? "
                + "ORDER BY id LIMIT ? FOR UPDATE SKIP LOCKED", ROW, now, limit);
    }

    public void markSent(long id, long now) {
        jdbcTemplate.update("UPDATE calendar_email SET status = 'SENT', sent_time = ?, attempts = attempts + 1, "
                + "last_error = NULL WHERE id = ?", now, id);
    }

    /** A failed try: tried again later, or FAILED after the last try. */
    public void markFailed(long id, String error, long nextAttempt, boolean last) {
        jdbcTemplate.update("UPDATE calendar_email SET status = ?, attempts = attempts + 1, last_error = ?, "
                + "next_attempt_time = ? WHERE id = ?", last ? "FAILED" : "PENDING",
                error == null ? null : error.substring(0, Math.min(1000, error.length())), nextAttempt, id);
    }

    /** Sent, failed and skipped emails older than the cut-off are deleted (they hold email addresses). */
    public int deleteOld(long before) {
        return jdbcTemplate.update("DELETE FROM calendar_email WHERE status <> 'PENDING' AND created_time < ?", before);
    }

    public List<Email> recent(String kind, int limit) {
        if (kind == null) {
            return jdbcTemplate.query("SELECT * FROM calendar_email ORDER BY id DESC LIMIT ?", ROW, limit);
        }
        return jdbcTemplate.query("SELECT * FROM calendar_email WHERE kind = ? ORDER BY id DESC LIMIT ?", ROW, kind, limit);
    }

    /** Confirmation emails written to an address since a time. */
    public int countVerifySince(String recipient, long since) {
        Integer n = jdbcTemplate.queryForObject("SELECT count(*) FROM calendar_email WHERE kind = 'VERIFY' "
                + "AND lower(recipient) = lower(?) AND created_time >= ?", Integer.class, recipient, since);
        return n == null ? 0 : n;
    }

    /**
     * Notes that a person was told about something. Returns false when they already were, so the caller skips
     * telling them again.
     */
    public boolean markNoticed(UUID subjectId, String recipientHash, String kind, long now) {
        return jdbcTemplate.update("INSERT INTO calendar_email_notice (subject_id, recipient_hash, kind, created_time) "
                + "VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING", subjectId, recipientHash, kind, now) > 0;
    }

    /** How many different things of one kind are noted for a person. */
    public int countNoticed(String recipientHash, String kind) {
        Integer n = jdbcTemplate.queryForObject("SELECT count(*) FROM calendar_email_notice WHERE recipient_hash = ? "
                + "AND kind = ?", Integer.class, recipientHash, kind);
        return n == null ? 0 : n;
    }

    public boolean wasNoticed(UUID subjectId, String recipientHash, String kind) {
        Integer n = jdbcTemplate.queryForObject("SELECT count(*) FROM calendar_email_notice WHERE subject_id = ? "
                + "AND recipient_hash = ? AND kind = ?", Integer.class, subjectId, recipientHash, kind);
        return n != null && n > 0;
    }

    /** A flag that cleared is news again if it comes back. */
    public void forget(Collection<UUID> subjectIds) {
        if (subjectIds.isEmpty()) {
            return;
        }
        jdbcTemplate.update("DELETE FROM calendar_email_notice WHERE subject_id = ANY(?)",
                ps -> ps.setArray(1, ps.getConnection().createArrayOf("uuid", subjectIds.toArray())));
    }
}
