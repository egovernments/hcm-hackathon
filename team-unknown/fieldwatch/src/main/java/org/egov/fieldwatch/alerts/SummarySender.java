package org.egov.fieldwatch.alerts;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.Comparator;
import java.util.List;
import java.util.stream.Stream;
import lombok.extern.slf4j.Slf4j;
import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.engine.EnvironmentName;
import org.egov.fieldwatch.store.FlagScope;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.kafka.KafkaException;
import org.springframework.stereotype.Component;

/** Sends each supervisor a short summary of the flags in their own areas, at fixed times of the day. */
@Slf4j
@Component
public class SummarySender {
    /** The deadline that runs now. */
    private static final String DUE = "(CASE WHEN f.status = 'NEW' THEN f.ack_due_at ELSE f.close_due_at END)";
    private static final String COUNTS = """
            SELECT count(*) FILTER (WHERE new) AS raised, count(*) FILTER (WHERE new AND severity = 'high') AS high,
                   count(*) FILTER (WHERE new AND severity = 'medium') AS medium, count(*) FILTER (WHERE new AND severity = 'low') AS low,
                   count(*) FILTER (WHERE open) AS open, count(*) FILTER (WHERE open AND due <= :now) AS late,
                   count(*) FILTER (WHERE open AND due > :now AND due <= :next) AS soon, count(*) FILTER (WHERE open AND level > 1) AS escalated,
                   count(*) FILTER (WHERE handled AND status = 'CLOSED') AS closed, count(*) FILTER (WHERE handled AND status = 'DISMISSED') AS dismissed
            FROM (SELECT f.severity, f.level, f.status, EXISTS (SELECT 1 FROM flag_event e WHERE e.flag_id = f.id
                         AND e.to_status IN ('CLOSED', 'DISMISSED') AND e.at > :since AND e.at <= :now) AS handled,
                          f.detected_at > :since AND f.detected_at <= :now AS new,\s"""
            + FlagScope.OPEN + " AS open, " + DUE + " AS due FROM flag f WHERE " + FlagScope.VISIBLE + ") flags";
    private static final String KINDS = "SELECT r.body->>'title' AS title, count(*) AS flags FROM flag f" + FlagScope.WITH_RULE
            + " WHERE f.detected_at > :since AND f.detected_at <= :now AND " + FlagScope.VISIBLE + " GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT :most";

    private record Person(String userId, String email, int attempts, Instant since) {}

    private final JdbcClient db;
    private final FlagScope scope;
    private final EmailChannel email;
    private final AlertProperties alerts;
    private final SummaryProperties settings;
    private final EnvironmentName environment;
    private final ZoneId zone;

    SummarySender(JdbcClient db, FlagScope scope, EmailChannel email, AlertProperties alerts, SummaryProperties settings,
                  EnvironmentName environment, FieldWatchProperties properties) {
        this.db = db;
        this.scope = scope;
        this.email = email;
        this.alerts = alerts;
        this.settings = settings;
        this.environment = environment;
        this.zone = properties.timezone();
    }

    /** campaignNow decides what is due. realNow is used only for retries. Returns how many emails were handed over. */
    public int send(Instant campaignNow, Instant realNow) {
        if (!settings.enabled() || settings.times().isEmpty() || !email.isReady()) return 0;
        List<Instant> slots = slotsAround(campaignNow);
        Instant slot = slots.stream().filter(s -> !s.isAfter(campaignNow)).max(Comparator.naturalOrder()).orElseThrow();
        if (Duration.between(slot, campaignNow).compareTo(settings.lateness()) > 0) return 0;
        Instant before = slots.stream().filter(s -> s.isBefore(slot)).max(Comparator.naturalOrder()).orElseThrow();
        Instant next = slots.stream().filter(s -> s.isAfter(campaignNow)).min(Comparator.naturalOrder()).orElseThrow();
        int sent = 0;
        for (Person person : waiting(slot, before, realNow)) {
            SummaryMail mail = write(person, slot, campaignNow, next);
            if (mail.isEmpty()) {
                save(person, slot, "SKIPPED", campaignNow, null);
                continue;
            }
            try {
                email.sendHtml(person.email(), mail.subject(zone), mail.body(zone, alerts.dashboardUrl().replaceAll("/+$", ""), environment.get()));
            } catch (KafkaException e) {
                boolean giveUp = person.attempts() >= alerts.retry().size();
                save(person, slot, giveUp ? "FAILED" : "PENDING", null, giveUp ? null : realNow.plus(alerts.retry().get(person.attempts())));
                log.warn("Summary email was not handed over: {}", e.getClass().getSimpleName());
                break;
            }
            save(person, slot, "SENT", campaignNow, null);
            sent++;
        }
        if (sent > 0) log.info("Handed {} summary emails to the mail service", sent);
        return sent;
    }

    /** Two days back, so there is always one before the last one. */
    private List<Instant> slotsAround(Instant now) {
        LocalDate today = now.atZone(zone).toLocalDate();
        return Stream.of(today.minusDays(2), today.minusDays(1), today, today.plusDays(1))
                .flatMap(day -> settings.times().stream().map(time -> day.atTime(time).atZone(zone).toInstant())).toList();
    }

    /** People whose summary is not dealt with yet. Each one goes on where their last one stopped, so no flag is left out or counted twice. */
    private List<Person> waiting(Instant slot, Instant before, Instant realNow) {
        return db.sql("""
                SELECT a.user_id, min(a.email) AS email, coalesce(max(m.attempts), 0) AS attempts,
                       coalesce((SELECT max(p.until) FROM summary_mail p WHERE p.user_id = a.user_id), :before::timestamptz) AS since
                FROM assignment a LEFT JOIN summary_mail m ON m.user_id = a.user_id AND m.slot = :slot
                WHERE a.email <> '' AND (m.state IS NULL OR m.state = 'PENDING' AND m.retry_at <= :real)
                GROUP BY a.user_id ORDER BY a.user_id LIMIT :most""")
                .param("slot", slot.atOffset(ZoneOffset.UTC)).param("before", before.atOffset(ZoneOffset.UTC))
                .param("real", realNow.atOffset(ZoneOffset.UTC)).param("most", alerts.emailsPerRun())
                .query((rs, n) -> new Person(rs.getString("user_id"), rs.getString("email"), rs.getInt("attempts"), rs.getTimestamp("since").toInstant())).list();
    }

    private SummaryMail write(Person person, Instant slot, Instant now, Instant next) {
        Viewer viewer = new Viewer(person.userId(), db.sql("SELECT area_path, level FROM assignment WHERE user_id = ? ORDER BY area_path")
                .param(person.userId()).query((rs, n) -> new Viewer.Area(rs.getString(1), rs.getInt(2))).list());
        SummaryMail.Counts counts = scope.query(COUNTS, viewer).param("since", person.since().atOffset(ZoneOffset.UTC))
                .param("now", now.atOffset(ZoneOffset.UTC)).param("next", next.atOffset(ZoneOffset.UTC))
                .query((rs, n) -> new SummaryMail.Counts(rs.getLong("raised"), rs.getLong("high"), rs.getLong("medium"), rs.getLong("low"),
                        rs.getLong("open"), rs.getLong("late"), rs.getLong("soon"), rs.getLong("escalated"),
                        rs.getLong("closed"), rs.getLong("dismissed"))).single();
        List<SummaryMail.Kind> kinds = scope.query(KINDS, viewer).param("since", person.since().atOffset(ZoneOffset.UTC))
                .param("now", now.atOffset(ZoneOffset.UTC)).param("most", settings.rules())
                .query((rs, n) -> new SummaryMail.Kind(rs.getString("title"), rs.getLong("flags"))).list();
        return new SummaryMail(slot, person.since(), viewer.areas(), counts, kinds);
    }

    private void save(Person person, Instant slot, String state, Instant until, Instant retryAt) {
        db.sql("""
                INSERT INTO summary_mail (user_id, slot, state, until, attempts, retry_at)
                VALUES (:user, :slot, :state, :until::timestamptz, :attempts, :retry::timestamptz)
                ON CONFLICT (user_id, slot) DO UPDATE SET state = excluded.state, until = excluded.until, attempts = excluded.attempts,
                                                          retry_at = excluded.retry_at""")
                .param("user", person.userId()).param("slot", slot.atOffset(ZoneOffset.UTC)).param("state", state)
                .param("until", until == null ? null : until.atOffset(ZoneOffset.UTC)).param("attempts", person.attempts() + 1)
                .param("retry", retryAt == null ? null : retryAt.atOffset(ZoneOffset.UTC)).update();
    }
}
