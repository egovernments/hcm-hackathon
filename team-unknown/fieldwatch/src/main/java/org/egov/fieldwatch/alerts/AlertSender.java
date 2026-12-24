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
import org.egov.fieldwatch.config.MailProperties;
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
        /** A new high flag goes alone. The rest are grouped: what was reported by person, new flags by person and severity. */
        String group() {
            if (level > 1) return recipient + " reported";
            return severity.equals("high") ? "alert " + id : recipient + " " + severity;
        }
    }

    private final JdbcClient db;
    private final EmailChannel email;
    private final ReportTemplate report;
    private final AreaNames names;
    private final String dashboard;
    private final String note;
    private final List<Duration> retry;
    private final int emailsPerRun;
    private final int linesPerDigest;

    AlertSender(JdbcClient db, EmailChannel email, ReportTemplate report, AreaNames names, AlertProperties properties, MailProperties mail) {
        this.db = db;
        this.email = email;
        this.report = report;
        this.names = names;
        this.dashboard = properties.dashboardUrl().replaceAll("/+$", "");
        this.note = mail.text().note();
        this.retry = List.copyOf(properties.retry());
        this.emailsPerRun = properties.emailsPerRun();
        this.linesPerDigest = properties.linesPerDigest();
    }

    /** campaignNow decides what is due. realNow is used only for retries. Returns how many emails were handed over. */
    public int send(Instant campaignNow, Instant realNow) {
        if (!email.isReady()) return 0;
        db.sql("""
                UPDATE outbox o SET state = 'SKIPPED' FROM flag f
                WHERE f.id = o.flag_id AND o.state = 'PENDING' AND f.status IN ('CLOSED','DISMISSED')""").update();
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
                if (group.get(0).level() > 1) sendReport(group, campaignNow);
                else email.send(group.get(0).recipient(), subject(group), body(group));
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

    /** The district supervisor is asked to follow up, the campaign manager gets the same list for information. */
    private void sendReport(List<Alert> group, Instant now) {
        ReportMail mail = new ReportMail(now, group.stream().map(a -> new ReportMail.Flag(a.flagId(), a.title(), a.severity(),
                Objects.requireNonNullElse(names.of(a.area()), a.area()), a.supervisor())).toList(),
                group.stream().anyMatch(a -> a.readerLevel() >= MANAGER));
        email.sendHtml(group.get(0).recipient(), report.subject(mail), report.html(mail));
    }

    private void retryLater(List<Long> ids, int failedBefore, Instant realNow) {
        boolean giveUp = failedBefore >= retry.size();
        db.sql("UPDATE outbox SET state = :state, attempts = :attempts, retry_at = :retry::timestamptz WHERE id = ANY(CAST(:ids AS bigint[]))")
                .param("state", giveUp ? "FAILED" : "PENDING").param("attempts", failedBefore + 1)
                .param("retry", giveUp ? null : realNow.plus(retry.get(failedBefore)).atOffset(ZoneOffset.UTC))
                .param("ids", ids.toArray(Long[]::new)).update();
    }

    private static String subject(List<Alert> group) {
        Alert first = group.get(0);
        if (group.size() == 1) return "Please check: " + first.title();
        return group.size() + " " + first.severity() + " flags to check";
    }

    private String body(List<Alert> group) {
        String flags = group.stream().limit(linesPerDigest).map(a -> a.title() + "\nArea: " + a.area()
                + "\nMeasured: " + plain(a.measured()) + ", limit: " + plain(a.threshold())
                + "\n" + dashboard + "/flags/" + a.flagId()).collect(Collectors.joining("\n\n"));
        int more = group.size() - linesPerDigest;
        return flags
                + (more > 0 ? "\n\nAnd " + more + " more: " + dashboard + "/" : "")
                + (note.isEmpty() ? "" : "\n\n" + note);
    }

    private static String plain(BigDecimal value) {
        return value.stripTrailingZeros().toPlainString();
    }

    private static Alert read(ResultSet rs, int row) throws SQLException {
        return new Alert(rs.getLong("id"), rs.getLong("flag_id"), rs.getString("recipient"), rs.getInt("level"),
                rs.getInt("attempts"), rs.getString("severity"), rs.getString("title"), rs.getString("area_path"),
                rs.getBigDecimal("measured"), rs.getBigDecimal("threshold"), rs.getString("supervisor"), rs.getInt("reader_level"));
    }
}
