package org.egov.fieldwatch.alerts;

import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.stream.Collectors;
import lombok.extern.slf4j.Slf4j;
import org.egov.fieldwatch.engine.AreaNames;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.kafka.KafkaException;
import org.springframework.stereotype.Component;

/** Hands waiting alerts to HCM's mail service. Emails hold counts, areas and field supervisors, never a worker's name, a GPS point
 * or child data. */
@Slf4j
@Component
public class AlertSender {
    /** From this level on, the reader of a report is a campaign manager. Level 2 is the district supervisor. */
    private static final int MANAGER = 3;

    private record Alert(long id, long flagId, String recipient, int level, int attempts, String severity,
                         String title, String area, BigDecimal measured, BigDecimal threshold, String supervisor, int readerLevel) {
        /** One email for each person: about their new flags, and about what was reported to them. */
        String group() {
            return recipient + (level > 1 ? " reported" : " new");
        }
    }

    private final JdbcClient db;
    private final EmailChannel email;
    private final ReportTemplate report;
    private final AreaNames names;
    private final String[] severities;
    private final boolean reports;
    private final List<Duration> retry;
    private final int emailsPerRun;

    AlertSender(JdbcClient db, EmailChannel email, ReportTemplate report, AreaNames names, AlertProperties properties) {
        this.db = db;
        this.email = email;
        this.report = report;
        this.names = names;
        this.severities = properties.severities().toArray(String[]::new);
        this.reports = properties.reports();
        this.retry = List.copyOf(properties.retry());
        this.emailsPerRun = properties.emailsPerRun();
    }

    /** campaignNow decides what is due. realNow is used only for retries. Returns how many emails were handed over. */
    public int send(Instant campaignNow, Instant realNow) {
        if (!email.isReady()) return 0;
        db.sql("""
                UPDATE outbox o SET state = 'SKIPPED' FROM flag f
                WHERE f.id = o.flag_id AND o.state = 'PENDING' AND (f.status IN ('CLOSED','DISMISSED')
                    OR o.level = 1 AND f.severity <> ALL (CAST(:severities AS text[])) OR o.level > 1 AND NOT :reports)""")
                .param("severities", severities).param("reports", reports).update();
        Map<String, List<Alert>> groups = db.sql("""
                SELECT o.id, o.flag_id, o.recipient, o.level, o.attempts, f.severity, r.body->>'title' AS title,
                       f.area_path, f.measured, f.threshold,
                       CASE WHEN o.level > 1 THEN (SELECT string_agg(DISTINCT s.user_id, ', ') FROM assignment s
                                                   WHERE s.level = 1 AND starts_with(f.area_path, s.area_path)) END AS supervisor,
                       (SELECT max(a.level) FROM assignment a WHERE a.email = o.recipient AND starts_with(f.area_path, a.area_path)) AS reader_level
                FROM outbox o JOIN flag f ON f.id = o.flag_id
                JOIN rule_version r ON r.rule_id = f.rule_id AND r.version = f.rule_version
                WHERE o.state = 'PENDING' AND o.next_try_at <= :now AND (o.retry_at IS NULL OR o.retry_at <= :real)
                ORDER BY o.level DESC, array_position(ARRAY['high','medium','low'], f.severity), o.next_try_at, o.id""")
                .param("now", campaignNow.atOffset(ZoneOffset.UTC)).param("real", realNow.atOffset(ZoneOffset.UTC))
                .query(AlertSender::read).list().stream()
                .collect(Collectors.groupingBy(Alert::group, LinkedHashMap::new, Collectors.toList()));
        int sent = 0;
        for (List<Alert> group : groups.values()) {
            if (sent == emailsPerRun) break;
            List<Long> ids = group.stream().map(Alert::id).toList();
            try {
                sendTogether(group, campaignNow);
            } catch (KafkaException e) {
                retryLater(ids, group.stream().mapToInt(Alert::attempts).max().orElse(0), realNow);
                log.warn("Alert email was not handed over: {}", e.getClass().getSimpleName());
                break;
            }
            db.sql("UPDATE outbox SET state = 'SENT', attempts = attempts + 1, sent_at = :at WHERE id = ANY(CAST(:ids AS bigint[]))")
                    .param("at", realNow.atOffset(ZoneOffset.UTC)).param("ids", ids.toArray(Long[]::new)).update();
            sent++;
        }
        if (sent > 0) log.info("Handed {} alert emails to the mail service", sent);
        return sent;
    }

    /** The field supervisor reads about new flags. Of late ones, the district supervisor is asked to follow up and the campaign manager is informed. */
    private void sendTogether(List<Alert> group, Instant now) {
        ReportMail mail = new ReportMail(now, group.stream().map(a -> new ReportMail.Flag(a.flagId(), a.title(), a.severity(),
                Objects.requireNonNullElse(names.of(a.area()), a.area()), a.measured(), a.threshold(), a.supervisor())).toList(), reader(group));
        email.sendHtml(group.get(0).recipient(), report.subject(mail), report.html(mail));
    }

    private static ReportMail.Reader reader(List<Alert> group) {
        if (group.get(0).level() == 1) return ReportMail.Reader.FIELD_SUPERVISOR;
        return group.stream().anyMatch(a -> a.readerLevel() >= MANAGER) ? ReportMail.Reader.CAMPAIGN_MANAGER : ReportMail.Reader.DISTRICT_SUPERVISOR;
    }

    private void retryLater(List<Long> ids, int failedBefore, Instant realNow) {
        boolean giveUp = failedBefore >= retry.size();
        db.sql("UPDATE outbox SET state = :state, attempts = :attempts, retry_at = :retry::timestamptz WHERE id = ANY(CAST(:ids AS bigint[]))")
                .param("state", giveUp ? "FAILED" : "PENDING").param("attempts", failedBefore + 1)
                .param("retry", giveUp ? null : realNow.plus(retry.get(failedBefore)).atOffset(ZoneOffset.UTC))
                .param("ids", ids.toArray(Long[]::new)).update();
    }

    private static Alert read(ResultSet rs, int row) throws SQLException {
        return new Alert(rs.getLong("id"), rs.getLong("flag_id"), rs.getString("recipient"), rs.getInt("level"),
                rs.getInt("attempts"), rs.getString("severity"), rs.getString("title"), rs.getString("area_path"),
                rs.getBigDecimal("measured"), rs.getBigDecimal("threshold"), rs.getString("supervisor"), rs.getInt("reader_level"));
    }
}
