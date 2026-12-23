package org.egov.fieldwatch.alerts;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.stream.Stream;
import lombok.extern.slf4j.Slf4j;
import org.egov.fieldwatch.auth.Assignments;
import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.config.SummaryProperties;
import org.egov.fieldwatch.engine.AreaNames;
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
                   count(*) FILTER (WHERE open) AS open, count(*) FILTER (WHERE mine) AS mine, count(*) FILTER (WHERE mine AND due <= :now) AS late,
                   count(*) FILTER (WHERE mine AND due > :now AND due <= :next) AS soon, count(*) FILTER (WHERE mine AND level > 1) AS escalated,
                   count(*) FILTER (WHERE handled AND status = 'CLOSED') AS closed, count(*) FILTER (WHERE handled AND status = 'DISMISSED') AS dismissed
            FROM (SELECT f.severity, f.level, f.status, EXISTS (SELECT 1 FROM flag_event e WHERE e.flag_id = f.id
                         AND e.to_status IN ('CLOSED', 'DISMISSED') AND e.at > :since AND e.at <= :now) AS handled,
                         f.detected_at > :since AND f.detected_at <= :now AS new,\s"""
            + FlagScope.OPEN + " AS open, " + FlagScope.OPEN + " AND " + FlagScope.MINE + " AS mine, " + DUE + " AS due FROM flag f WHERE "
            + FlagScope.VISIBLE + ") flags";
    private static final String KINDS = "SELECT r.body->>'title' AS title, count(*) AS flags FROM flag f" + FlagScope.WITH_RULE
            + " WHERE f.detected_at > :since AND f.detected_at <= :now AND " + FlagScope.VISIBLE + " GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT :most";

    /** attempts: how often it was tried before. since: up to where their last summary counted. */
    private record Person(String userId, String email, int attempts, Instant since) {}

    private final JdbcClient db;
    private final FlagScope scope;
    private final Assignments assignments;
    private final AreaNames names;
    private final EmailChannel email;
    private final SummaryProperties settings;
    private final List<Duration> retry;
    private final int emailsPerRun;
    private final String dashboard;
    private final ZoneId zone;
    private final String tenant;
    private final String campaign;

    SummarySender(JdbcClient db, FlagScope scope, Assignments assignments, AreaNames names, EmailChannel email, SummaryProperties settings,
                  AlertProperties alerts, FieldWatchProperties properties) {
        this.db = db;
        this.scope = scope;
        this.assignments = assignments;
        this.names = names;
        this.email = email;
        this.settings = settings;
        this.retry = List.copyOf(alerts.retry());
        this.emailsPerRun = alerts.emailsPerRun();
        this.dashboard = alerts.dashboardUrl().replaceAll("/+$", "");
        this.zone = properties.timezone();
        this.tenant = properties.tenant();
        this.campaign = Objects.toString(properties.campaign(), "");
    }

    /** campaignNow decides what is due. realNow is used only for retries. Returns how many emails were handed over. */
    public int send(Instant campaignNow, Instant realNow) {
        if (!settings.isOn() || !email.isReady()) return 0;
        List<Instant> slots = slotsAround(campaignNow);
        Instant slot = slots.stream().filter(s -> !s.isAfter(campaignNow)).max(Comparator.naturalOrder()).orElseThrow();
        if (Duration.between(slot, campaignNow).compareTo(settings.lateness()) > 0) return 0;
        Instant before = slots.stream().filter(s -> s.isBefore(slot)).max(Comparator.naturalOrder()).orElseThrow();
        Instant next = slots.stream().filter(s -> s.isAfter(campaignNow)).min(Comparator.naturalOrder()).orElseThrow();
        int sent = 0;
        for (Person person : waiting(slot, before, realNow)) {
            if (!take(person, slot, realNow)) continue;
            SummaryMail mail = write(person, slot, campaignNow, next);
            if (mail.isEmpty()) {
                finish(person, slot, "SKIPPED", campaignNow);
                continue;
            }
            try {
                email.sendHtml(person.email(), mail.subject(zone), mail.body(zone, dashboard, signature()));
            } catch (KafkaException e) {
                if (person.attempts() >= retry.size()) finish(person, slot, "FAILED", null);
                log.warn("Summary email was not handed over: {}", e.getClass().getSimpleName());
                break;
            }
            finish(person, slot, "SENT", campaignNow);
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
                       coalesce((SELECT max(p.until) FROM summary_mail p WHERE p.tenant = :tenant AND p.campaign = :campaign
                                 AND p.user_id = a.user_id AND p.slot < :slot), :before) AS since
                FROM assignment a LEFT JOIN summary_mail m ON m.tenant = :tenant AND m.campaign = :campaign AND m.user_id = a.user_id AND m.slot = :slot
                WHERE a.email <> '' AND (m.state IS NULL OR m.state = 'PENDING' AND m.retry_at <= :real)
                GROUP BY a.user_id ORDER BY a.user_id LIMIT :most""")
                .param("tenant", tenant).param("campaign", campaign).param("slot", utc(slot)).param("before", utc(before)).param("real", utc(realNow))
                .param("most", emailsPerRun)
                .query((rs, n) -> new Person(rs.getString("user_id"), rs.getString("email"), rs.getInt("attempts"), rs.getTimestamp("since").toInstant())).list();
    }

    /** False when another engine is at it. If this one stops halfway, or the mail service does not answer, it is tried again after the next wait. */
    private boolean take(Person person, Instant slot, Instant realNow) {
        Duration wait = retry.get(Math.min(person.attempts(), retry.size() - 1));
        return db.sql("""
                INSERT INTO summary_mail AS m (tenant, campaign, user_id, slot, state, attempts, retry_at)
                VALUES (:tenant, :campaign, :user, :slot, 'PENDING', 1, :retry)
                ON CONFLICT (tenant, campaign, user_id, slot) DO UPDATE SET attempts = m.attempts + 1, retry_at = excluded.retry_at
                WHERE m.state = 'PENDING' AND m.retry_at <= :real""")
                .params(key(person, slot)).param("retry", utc(realNow.plus(wait))).param("real", utc(realNow)).update() == 1;
    }

    private void finish(Person person, Instant slot, String state, Instant until) {
        db.sql("""
                UPDATE summary_mail SET state = :state, until = CAST(:until AS timestamptz)
                WHERE tenant = :tenant AND campaign = :campaign AND user_id = :user AND slot = :slot""")
                .params(key(person, slot)).param("state", state).param("until", until == null ? null : utc(until)).update();
    }

    private Map<String, Object> key(Person person, Instant slot) {
        return Map.of("tenant", tenant, "campaign", campaign, "user", person.userId(), "slot", utc(slot));
    }

    private SummaryMail write(Person person, Instant slot, Instant now, Instant next) {
        Viewer viewer = new Viewer(person.userId(), assignments.of(person.userId()));
        Map<String, Object> period = Map.of("since", utc(person.since()), "now", utc(now));
        SummaryMail.Counts counts = scope.query(COUNTS, viewer).params(period).param("next", utc(next))
                .query((rs, n) -> new SummaryMail.Counts(rs.getLong("raised"), rs.getLong("high"), rs.getLong("medium"), rs.getLong("low"),
                        rs.getLong("open"), rs.getLong("mine"), rs.getLong("late"), rs.getLong("soon"), rs.getLong("escalated"),
                        rs.getLong("closed"), rs.getLong("dismissed"))).single();
        List<SummaryMail.Kind> kinds = scope.query(KINDS, viewer).params(period).param("most", settings.rules())
                .query((rs, n) -> new SummaryMail.Kind(rs.getString("title"), rs.getLong("flags"))).list();
        List<String> areas = viewer.areas().stream().map(path -> Objects.requireNonNullElse(names.of(path), path)).toList();
        return new SummaryMail(slot, person.since(), areas, counts, kinds);
    }

    private String signature() {
        return settings.signature().isEmpty() ? Objects.requireNonNullElse(names.ofTenant(), "FieldWatch") : settings.signature();
    }

    private static OffsetDateTime utc(Instant time) {
        return time.atOffset(ZoneOffset.UTC);
    }
}
