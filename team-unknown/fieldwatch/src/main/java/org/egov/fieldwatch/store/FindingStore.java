package org.egov.fieldwatch.store;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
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

    /** What saving a finding did. UPDATED: the flag was there and got other numbers. */
    public enum Saved { NEW, UPDATED, SAME }

    /** Returns true for a new flag. A known fingerprint only gets fresh evidence, so a re-run never duplicates. */
    @Transactional
    public boolean save(Finding f, Instant now) {
        return save(f, now, null) == Saved.NEW;
    }

    /** @param analysis the analysis that found it, or null when the engine runs by itself */
    @Transactional
    public Saved save(Finding f, Instant now, Long analysis) {
        String severity = f.rule().severity();
        Instant ackDue = timers.reviewDue(severity, now);
        Instant closeDue = timers.closeDue(severity, now, properties.timezone());
        Long id = db.sql("""
                INSERT INTO flag (fingerprint, rule_id, rule_version, severity, tenant, campaign, worker_ref, area_path, day,
                                  measured, threshold, evidence, condition_values, event_at, detected_at, ack_due_at, close_due_at,
                                  analysis_id)
                VALUES (:fp, :rule, :version, :severity, :tenant, :campaign, :worker, :area, :day,
                        :measured, :threshold, :evidence::jsonb, :values::jsonb, :event, :now, :ack::timestamptz, :close::timestamptz, :analysis::bigint)
                ON CONFLICT (fingerprint) DO NOTHING RETURNING id""")
                .param("fp", f.fingerprint()).param("rule", f.rule().id()).param("version", f.rule().version())
                .param("severity", severity).param("tenant", properties.tenant()).param("campaign", f.campaign()).param("worker", f.workerRef())
                .param("area", f.areaPath()).param("day", f.day()).param("measured", f.measured())
                .param("threshold", f.threshold()).param("evidence", JsonText.of(mapper, f.evidence())).param("values", JsonText.of(mapper, f.values()))
                .param("event", at(f.eventAt())).param("analysis", analysis)
                .param("now", at(now)).param("ack", at(ackDue)).param("close", at(closeDue))
                .query(Long.class).optional().orElse(null);
        if (id == null) {
            return refresh(f, now, ackDue, closeDue) ? Saved.UPDATED : Saved.SAME;
        }
        db.sql("INSERT INTO flag_event (flag_id, actor, action, to_status, at) VALUES (?, 'engine', 'RAISED', 'NEW', ?)")
                .params(id, at(now)).update();
        firstAlert(id, f, now);
        return Saved.NEW;
    }

    /**
     * A finished flag keeps the numbers the supervisor decided on. One that nobody opened follows a newer version of its rule, so a list
     * never shows two limits or two severities for the same rule. With another severity, or without a deadline so far, its deadlines start now.
     * Returns whether its number changed.
     */
    private boolean refresh(Finding f, Instant now, Instant ackDue, Instant closeDue) {
        record Known(long id, int level, boolean startsNow, boolean changed) {}
        Known known = db.sql("""
                WITH known AS (SELECT id, measured, severity <> :severity OR status = 'NEW' AND ack_due_at IS NULL AND :ack::timestamptz IS NOT NULL AS starts_now
                               FROM flag
                               WHERE fingerprint = :fp AND (rule_version = :version AND status NOT IN ('CLOSED', 'DISMISSED')
                                                            OR rule_version < :version AND status = 'NEW') FOR UPDATE)
                UPDATE flag SET measured = :measured, evidence = :evidence::jsonb, condition_values = :values::jsonb, rule_version = :version, threshold = :threshold,
                       severity = :severity,
                       ack_due_at = CASE WHEN known.starts_now THEN :ack::timestamptz ELSE ack_due_at END,
                       close_due_at = CASE WHEN known.starts_now THEN :close::timestamptz ELSE close_due_at END
                FROM known WHERE flag.id = known.id RETURNING flag.id, flag.level, known.starts_now, flag.measured <> known.measured""")
                .param("fp", f.fingerprint()).param("version", f.rule().version()).param("measured", f.measured())
                .param("evidence", JsonText.of(mapper, f.evidence())).param("values", JsonText.of(mapper, f.values()))
                .param("threshold", f.threshold()).param("severity", f.rule().severity())
                .param("ack", at(ackDue)).param("close", at(closeDue))
                .query((rs, n) -> new Known(rs.getLong(1), rs.getInt(2), rs.getBoolean(3), rs.getBoolean(4))).optional().orElse(null);
        if (known != null && known.startsNow() && known.level() == 1) firstAlert(known.id(), f, now);
        return known != null && known.changed();
    }

    /**
     * One alert for each field supervisor of the area. Only a flag without a deadline can wait for the daily summary. The others are reported,
     * and their supervisor must hear of them first.
     */
    private void firstAlert(long id, Finding f, Instant now) {
        String severity = f.rule().severity();
        if (timers.review(severity) == null && summary.isOn()) return;
        db.sql("""
                INSERT INTO outbox (flag_id, level, recipient, next_try_at)
                SELECT DISTINCT :id, 1, email, :at::timestamptz FROM assignment WHERE level = 1 AND starts_with(:area, area_path)
                ON CONFLICT (flag_id, level, recipient) DO UPDATE SET state = 'PENDING', next_try_at = excluded.next_try_at
                WHERE outbox.state = 'SKIPPED'""") // its severity had no email before, and may have one now
                .param("id", id).param("area", f.areaPath()).param("at", at(timers.firstAlert(severity, now, properties.timezone()))).update();
    }

    /**
     * Reports each flag that nobody handled in time: it goes one level up, and its district supervisor and campaign managers are told together.
     * In one statement, because a whole day of flags can be late at once. Returns how many were reported.
     */
    @Transactional
    public int escalate(Instant now) {
        Limits.Escalation up = Limits.current().escalation();
        return db.sql("""
                WITH late AS (
                  SELECT id, area_path, severity, status, level + 1 AS level FROM flag
                  WHERE (status = 'NEW' AND ack_due_at <= :now
                         AND level < CASE severity WHEN 'high' THEN :high WHEN 'medium' THEN :medium ELSE :low END)
                     OR (status IN ('IN_REVIEW','VALIDATED','ACTION') AND close_due_at <= :now
                         AND level < :close AND severity <> 'low')
                  ORDER BY id FOR UPDATE),
                moved AS (
                  UPDATE flag f SET level = late.level, ack_due_at = CASE WHEN late.status = 'NEW' THEN
                    CASE late.severity WHEN 'high' THEN :highDue::timestamptz WHEN 'medium' THEN :mediumDue::timestamptz ELSE :lowDue::timestamptz END END
                  FROM late WHERE f.id = late.id),
                noted AS (
                  INSERT INTO flag_event (flag_id, actor, action, from_status, to_status, note, changes, at)
                  SELECT id, 'engine', 'ESCALATED', status, status,
                         CASE status WHEN 'NEW' THEN 'Review not started in time' ELSE 'Not closed in time' END,
                         jsonb_build_object('level', level), :now FROM late ORDER BY id),
                told AS (
                  INSERT INTO outbox (flag_id, level, recipient, next_try_at)
                  SELECT DISTINCT late.id, late.level, a.email, :now
                  FROM late JOIN assignment a ON a.level > 1 AND starts_with(late.area_path, a.area_path)
                  ON CONFLICT DO NOTHING)
                SELECT count(*) FROM late""").param("now", at(now)).param("high", up.highMaxLevel()).param("medium", up.mediumMaxLevel())
                .param("low", up.lowMaxLevel()).param("close", up.closeMaxLevel()).param("highDue", at(timers.reviewDue("high", now)))
                .param("mediumDue", at(timers.reviewDue("medium", now))).param("lowDue", at(timers.reviewDue("low", now)))
                .query(Integer.class).single();
    }

    static OffsetDateTime at(Instant t) {
        return t == null ? null : t.atOffset(ZoneOffset.UTC);
    }
}
