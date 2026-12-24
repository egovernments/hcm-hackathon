package org.egov.fieldwatch.alerts;

import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import lombok.extern.slf4j.Slf4j;
import org.egov.fieldwatch.auth.Assignments;
import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.config.OverdueProperties;
import org.egov.fieldwatch.engine.AreaNames;
import org.egov.fieldwatch.store.FlagScope;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.kafka.KafkaException;
import org.springframework.stereotype.Component;

/**
 * Tells district supervisors which flags their field supervisors have not finished in the time allowed for the severity, so they can follow up.
 * Campaign managers get the same list for their information.
 * One email lists all of them. The next one goes out only when another flag has passed its time, and not before the gap is over.
 */
@Slf4j
@Component
public class OverdueSender {
    /** The moment a flag has been open for too long. */
    private static final String LATE_AT = "(f.detected_at + CASE f.severity WHEN 'high' THEN CAST(:high AS interval)"
            + " WHEN 'medium' THEN CAST(:medium AS interval) ELSE CAST(:low AS interval) END)";
    private static final String LATE = FlagScope.OPEN + " AND " + LATE_AT + " <= :now";
    private static final String BY_SEVERITY = "array_position(ARRAY['high','medium','low'], f.severity)";
    private static final String SUPERVISOR =
            "(SELECT string_agg(DISTINCT s.user_id, ', ') FROM assignment s WHERE s.level = 1 AND starts_with(f.area_path, s.area_path))";
    private static final String WAITING = """
            SELECT p.user_id, p.email, p.level, p.attempts, p.until, p.since FROM (
              SELECT a.user_id, min(a.email) AS email, max(a.level) AS level, coalesce(max(m.attempts), 0) AS attempts, max(m.until) AS until,
                     max(m.until) FILTER (WHERE m.until <= :now) AS since -- a later day may have been played first in the same database
              FROM assignment a LEFT JOIN overdue_mail m ON m.tenant = :tenant AND m.campaign = :campaign AND m.user_id = a.user_id
              WHERE a.email <> '' AND (m.retry_at IS NULL OR m.retry_at <= :real)
              GROUP BY a.user_id HAVING max(a.level) IN (:levels)) p
            WHERE (p.since IS NULL OR p.since + CAST(:gap AS interval) <= :now) AND EXISTS (
              SELECT 1 FROM flag f JOIN assignment own ON own.user_id = p.user_id AND starts_with(f.area_path, own.area_path)
              WHERE (f.tenant IS NULL OR f.tenant = :tenant) AND (:campaign = '' OR f.campaign = :campaign) AND\s""" + LATE
            + " AND (p.since IS NULL OR " + LATE_AT + " > p.since)) ORDER BY p.user_id LIMIT :most";

    /** until: up to where their last email counted, as it is saved. */
    private record Person(String userId, String email, int level, int attempts, OffsetDateTime until) {}

    private final JdbcClient db;
    private final FlagScope scope;
    private final Assignments assignments;
    private final AreaNames names;
    private final OverdueTemplate template;
    private final EmailChannel email;
    private final OverdueProperties settings;
    private final List<Duration> retry;
    private final int emailsPerRun;
    private final String tenant;
    private final String campaign;

    OverdueSender(JdbcClient db, FlagScope scope, Assignments assignments, AreaNames names, OverdueTemplate template, EmailChannel email,
                  OverdueProperties settings, AlertProperties alerts, FieldWatchProperties properties) {
        this.db = db;
        this.scope = scope;
        this.assignments = assignments;
        this.names = names;
        this.template = template;
        this.email = email;
        this.settings = settings;
        this.retry = List.copyOf(alerts.retry());
        this.emailsPerRun = alerts.emailsPerRun();
        this.tenant = Objects.toString(properties.tenant(), "");
        this.campaign = Objects.toString(properties.campaign(), "");
    }

    /** campaignNow decides what is late. realNow is used only for retries. Returns how many emails were handed over. */
    public int send(Instant campaignNow, Instant realNow) {
        if (!settings.isOn() || !email.isReady()) return 0;
        int sent = 0;
        for (Person person : waiting(campaignNow, realNow)) {
            if (!take(person, realNow)) continue;
            OverdueMail mail = write(person, campaignNow);
            if (mail.total() > 0) { // 0 when the last one was closed a moment ago
                try {
                    email.sendHtml(person.email(), template.subject(mail), template.html(mail));
                } catch (KafkaException e) {
                    log.warn("Email about overdue flags was not handed over: {}", e.getClass().getSimpleName());
                    break;
                }
                sent++;
            }
            finish(person, campaignNow, realNow);
        }
        if (sent > 0) log.info("Handed {} emails about overdue flags to the mail service", sent);
        return sent;
    }

    private List<Person> waiting(Instant now, Instant realNow) {
        return db.sql(WAITING).params(limits(now)).param("tenant", tenant).param("campaign", campaign).param("real", utc(realNow))
                .param("levels", settings.levels()).param("gap", seconds(settings.gap())).param("most", emailsPerRun)
                .query((rs, n) -> new Person(rs.getString("user_id"), rs.getString("email"), rs.getInt("level"), rs.getInt("attempts"),
                        rs.getObject("until", OffsetDateTime.class))).list();
    }

    /** False when another engine is at it, or has just sent it. If the mail service does not answer, it is tried again after the next wait. */
    private boolean take(Person person, Instant realNow) {
        Duration wait = retry.get(Math.min(person.attempts(), retry.size() - 1));
        return db.sql("""
                INSERT INTO overdue_mail AS m (tenant, campaign, user_id, attempts, retry_at) VALUES (:tenant, :campaign, :user, 1, :retry)
                ON CONFLICT (tenant, campaign, user_id) DO UPDATE SET attempts = m.attempts + 1, retry_at = excluded.retry_at
                WHERE m.retry_at <= :real AND m.until IS NOT DISTINCT FROM CAST(:until AS timestamptz)""")
                .params(key(person)).param("retry", utc(realNow.plus(wait))).param("real", utc(realNow)).param("until", person.until()).update() == 1;
    }

    private void finish(Person person, Instant now, Instant realNow) {
        db.sql("UPDATE overdue_mail SET until = :now, attempts = 0, retry_at = :real WHERE tenant = :tenant AND campaign = :campaign AND user_id = :user")
                .params(key(person)).param("now", utc(now)).param("real", utc(realNow)).update();
    }

    private Map<String, Object> key(Person person) {
        return Map.of("tenant", tenant, "campaign", campaign, "user", person.userId());
    }

    private OverdueMail write(Person person, Instant now) {
        Viewer viewer = new Viewer(person.userId(), assignments.of(person.userId()));
        String where = " WHERE " + LATE + " AND " + FlagScope.VISIBLE;
        List<OverdueMail.Count> counts = scope.query("SELECT f.severity, count(*) AS flags FROM flag f" + where + " GROUP BY f.severity ORDER BY " + BY_SEVERITY, viewer)
                .params(limits(now)).query((rs, n) -> new OverdueMail.Count(rs.getString("severity"), rs.getLong("flags"))).list();
        List<OverdueMail.Late> flags = scope.query("SELECT f.id, r.body->>'title' AS title, f.severity, f.area_path, f.detected_at, "
                + SUPERVISOR + " AS supervisor FROM flag f" + FlagScope.WITH_RULE
                + where + " ORDER BY " + BY_SEVERITY + ", f.detected_at, f.id LIMIT :rows", viewer).params(limits(now)).param("rows", settings.rows())
                .query((rs, n) -> new OverdueMail.Late(rs.getLong("id"), rs.getString("title"), rs.getString("severity"),
                        Objects.requireNonNullElse(names.of(rs.getString("area_path")), rs.getString("area_path")), rs.getString("supervisor"),
                        Duration.between(rs.getObject("detected_at", OffsetDateTime.class).toInstant(), now))).list();
        return new OverdueMail(now, counts, flags, person.level() >= settings.managerLevel());
    }

    private Map<String, Object> limits(Instant now) {
        Map<String, Object> values = new HashMap<>();
        values.put("now", utc(now));
        for (String severity : List.of("high", "medium", "low")) values.put(severity, seconds(settings.limit(severity)));
        return values;
    }

    private static String seconds(Duration time) {
        return time.toSeconds() + " seconds";
    }

    private static OffsetDateTime utc(Instant time) {
        return time.atOffset(ZoneOffset.UTC);
    }
}
