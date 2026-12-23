package org.egov.fieldwatch.store;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import org.egov.fieldwatch.checks.Finding;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.config.JsonText;
import org.egov.fieldwatch.config.Limits;
import org.egov.fieldwatch.config.SummaryProperties;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

/** The engine's side of the flag store: new flags, fresh evidence, queued alerts. */
@Repository
public class FindingStore {
    private final JdbcClient db;
    private final ObjectMapper mapper;
    private final FieldWatchProperties properties;
    private final Timers timers;
    private final SummaryProperties summary;

    FindingStore(JdbcClient db, ObjectMapper mapper, FieldWatchProperties properties, Timers timers, SummaryProperties summary) {
        this.db = db;
        this.mapper = mapper;
        this.properties = properties;
        this.timers = timers;
        this.summary = summary;
    }

    /** Fails when the flag store is gone, for example after its container restarted empty. */
    public void checkAvailable() {
        db.sql("SELECT count(*) FROM rule_version").query(Long.class).single();
    }

    /** The time of the newest entry in the audit trail, or null without one. */
    public Instant lastEvent() {
        return db.sql("SELECT max(at) FROM flag_event").query((rs, n) -> rs.getObject(1, OffsetDateTime.class)).list().stream()
                .filter(Objects::nonNull).map(OffsetDateTime::toInstant).findFirst().orElse(null);
    }

    /** Returns true for a new flag. A known fingerprint only gets fresh evidence, so a re-run never duplicates. */
    @Transactional
    public boolean save(Finding f, Instant now) {
        String severity = f.rule().severity();
        Instant ackDue = timers.reviewDue(severity, now);
        Instant closeDue = timers.closeDue(severity, now, properties.timezone());
        Long id = db.sql("""
                INSERT INTO flag (fingerprint, rule_id, rule_version, severity, tenant, campaign, worker_ref, area_path, day,
                                  measured, threshold, evidence, event_at, detected_at, ack_due_at, close_due_at)
                VALUES (:fp, :rule, :version, :severity, :tenant, :campaign, :worker, :area, :day,
                        :measured, :threshold, :evidence::jsonb, :event, :now, :ack::timestamptz, :close::timestamptz)
                ON CONFLICT (fingerprint) DO NOTHING RETURNING id""")
                .param("fp", f.fingerprint()).param("rule", f.rule().id()).param("version", f.rule().version())
                .param("severity", severity).param("tenant", properties.tenant()).param("campaign", f.campaign()).param("worker", f.workerRef())
                .param("area", f.areaPath()).param("day", f.day()).param("measured", f.measured())
                .param("threshold", f.threshold()).param("evidence", JsonText.of(mapper, f.evidence())).param("event", at(f.eventAt()))
                .param("now", at(now)).param("ack", at(ackDue)).param("close", at(closeDue))
                .query(Long.class).optional().orElse(null);
        if (id == null) {
            // A finished flag keeps the numbers the supervisor decided on. One that nobody opened follows a newer version of its rule,
            // so a list never shows two limits for the same rule.
            db.sql("""
                    UPDATE flag SET measured = :measured, evidence = :evidence::jsonb, rule_version = :version, threshold = :threshold
                    WHERE fingerprint = :fp AND (rule_version = :version AND status NOT IN ('CLOSED', 'DISMISSED')
                                                 OR rule_version < :version AND status = 'NEW')""")
                    .param("measured", f.measured()).param("evidence", JsonText.of(mapper, f.evidence())).param("fp", f.fingerprint())
                    .param("version", f.rule().version()).param("threshold", f.threshold()).update();
            return false;
        }
        db.sql("INSERT INTO flag_event (flag_id, actor, action, to_status, at) VALUES (?, 'engine', 'RAISED', 'NEW', ?)")
                .params(id, at(now)).update();
        // Only a flag without a deadline can wait for the daily summary. The others move up, and their supervisor must hear of them first.
        if (ackDue != null || !summary.isOn()) queueAlerts(id, 1, f.areaPath(), Timers.firstAlert(severity, now, properties.timezone()));
        return true;
    }

    /** One alert for each person who looks after this area at this level. */
    void queueAlerts(long id, int level, String area, Instant sendAt) {
        db.sql("""
                INSERT INTO outbox (flag_id, level, recipient, next_try_at)
                SELECT DISTINCT :id, level, email, :at::timestamptz FROM assignment
                WHERE level = :level AND starts_with(:area, area_path)
                ON CONFLICT DO NOTHING""")
                .param("id", id).param("level", level).param("area", area).param("at", at(sendAt)).update();
    }

    /** Raises each late flag by one level and restarts its review timer. Returns how many went up. */
    @Transactional
    public int escalate(Instant now) {
        record Late(long id, String area, String severity, String status, int level) {}
        Limits.Escalation up = Limits.current().escalation();
        List<Late> late = db.sql("""
                SELECT id, area_path, severity, status, level FROM flag
                WHERE (status = 'NEW' AND ack_due_at <= :now
                       AND level < CASE severity WHEN 'high' THEN :high WHEN 'medium' THEN :medium ELSE :low END)
                   OR (status IN ('IN_REVIEW','VALIDATED','ACTION') AND close_due_at <= :now
                       AND level < :close AND severity <> 'low')
                ORDER BY id FOR UPDATE""").param("now", at(now)).param("high", up.highMaxLevel()).param("medium", up.mediumMaxLevel())
                .param("low", up.lowMaxLevel()).param("close", up.closeMaxLevel())
                .query((rs, n) -> new Late(rs.getLong(1), rs.getString(2), rs.getString(3), rs.getString(4), rs.getInt(5))).list();
        for (Late f : late) {
            boolean waiting = f.status().equals("NEW");
            int level = f.level() + 1;
            db.sql("UPDATE flag SET level = ?, ack_due_at = ?::timestamptz WHERE id = ?")
                    .params(Arrays.asList(level, waiting ? at(timers.reviewDue(f.severity(), now)) : null, f.id())).update();
            db.sql("""
                    INSERT INTO flag_event (flag_id, actor, action, from_status, to_status, note, changes, at)
                    VALUES (?, 'engine', 'ESCALATED', ?, ?, ?, ?::jsonb, ?)""")
                    .params(f.id(), f.status(), f.status(), waiting ? "Review not started in time" : "Not closed in time",
                            JsonText.of(mapper, Map.of("level", level)), at(now)).update();
            queueAlerts(f.id(), level, f.area(), now);
        }
        return late.size();
    }

    static OffsetDateTime at(Instant t) {
        return t == null ? null : t.atOffset(ZoneOffset.UTC);
    }
}
