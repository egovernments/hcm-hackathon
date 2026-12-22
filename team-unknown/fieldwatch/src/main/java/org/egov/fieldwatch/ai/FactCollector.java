package org.egov.fieldwatch.ai;

import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.TreeMap;
import java.util.function.Predicate;
import java.util.stream.Collectors;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** Reads the flag history of one district and replaces every id with a label. */
@Repository
class FactCollector {
    private static final int EARLIER_INSIGHTS = 40;
    private static final String HISTORY = """
            SELECT f.id, f.rule_id, f.severity, f.level, f.worker_ref, f.area_path, f.day, f.measured, f.threshold, f.status,
                   f.event_at, f.detected_at, r.body->>'title' AS title, r.body->>'innocent_reason' AS innocent_reason,
                   r.body->>'explanation' AS explanation, f.context->>'contact_made' AS contact_made,
                   f.context->>'action_type' AS action_type, f.context->>'finding' AS finding, f.context->>'outcome' AS outcome,
                   done.at AS finished_at, done.actor AS finished_by, done.reason_code, done.note,
                   (SELECT min(at) FROM flag_event WHERE flag_id = f.id AND action = 'START_REVIEW') AS reviewed_at,
                   EXISTS (SELECT 1 FROM flag_event WHERE flag_id = f.id AND action = 'ESCALATED' AND from_status = 'NEW') AS late_review,
                   EXISTS (SELECT 1 FROM flag_event WHERE flag_id = f.id AND action = 'ESCALATED' AND from_status <> 'NEW') AS late_finish
            FROM flag f JOIN rule_version r ON r.rule_id = f.rule_id AND r.version = f.rule_version
            LEFT JOIN LATERAL (SELECT at, actor, reason_code, note FROM flag_event
                               WHERE flag_id = f.id AND to_status IN ('CLOSED', 'DISMISSED') ORDER BY id DESC LIMIT 1) done ON true
            WHERE starts_with(f.area_path, :scope) AND f.day > :today::date - :days AND f.day <= :today::date
            ORDER BY f.id""";

    private record Row(long id, String rule, String title, String explanation, String innocentReason, String severity, int level,
                       String worker, String area, LocalDate day, BigDecimal measured, BigDecimal limit, String status, Instant eventAt,
                       Instant detectedAt, Instant reviewedAt, Instant finishedAt, String finishedBy, boolean lateReview,
                       boolean lateFinish, String reason, String contact, String action, String finding, String outcome, String note) {
        boolean finished() {
            return status.equals("CLOSED") || status.equals("DISMISSED");
        }
    }

    private record Assigned(String userId, String area) {}

    private final JdbcClient db;
    private final AiProperties ai;
    private final ZoneId zone;

    FactCollector(JdbcClient db, AiProperties ai, FieldWatchProperties properties) {
        this.db = db;
        this.ai = ai;
        this.zone = properties.timezone();
    }

    /** The districts that have flags: the first part of each area path. */
    List<String> scopes() {
        return db.sql("SELECT DISTINCT split_part(area_path, '/', 1) || '/' FROM flag ORDER BY 1").query(String.class).list();
    }

    Facts collect(String scope, Instant now) {
        LocalDate today = LocalDate.ofInstant(now, zone);
        List<Row> all = db.sql(HISTORY).param("scope", scope).param("today", today).param("days", ai.historyDays())
                .query((rs, n) -> row(rs)).list();
        List<Assigned> assigned = db.sql("SELECT user_id, area_path FROM assignment WHERE level = 1 ORDER BY user_id, area_path")
                .query((rs, n) -> new Assigned(rs.getString(1), rs.getString(2))).list();
        Map<Long, String> supervisorOf = new LinkedHashMap<>();
        for (Row row : all) supervisorOf.put(row.id(), supervisor(row, assigned));

        List<Row> sent = all.subList(Math.max(0, all.size() - ai.maxFlags()), all.size());
        Labels workers = new Labels("W"), areas = new Labels("A"), supervisors = new Labels("S"), refs = new Labels("F");
        areas.of(scope);
        List<Facts.FlagFact> flags = sent.stream().map(r -> new Facts.FlagFact(refs.of(String.valueOf(r.id())), r.rule(), r.severity(),
                r.level(), workers.of(r.worker()), areas.of(r.area()), supervisors.of(supervisorOf.get(r.id())),
                ChronoUnit.DAYS.between(r.day(), today), r.eventAt().atZone(zone).getHour(), plain(r.measured()), plain(r.limit()),
                r.status(), r.lateReview(), r.lateFinish(), minutes(r.detectedAt(), r.reviewedAt()),
                minutes(r.detectedAt(), r.finishedAt()), r.reason(), r.contact(), r.action(),
                r.finished() ? r.finding() != null : null, r.finished() ? r.outcome() != null : null,
                words(r.finding()), words(r.outcome()), words(r.note()))).toList();
        return new Facts(rules(all), areas(all, scope, areas), supervisors(all, supervisorOf, supervisors), flags,
                all.size() - sent.size(), earlier(scope, areas), new Facts.Keys(refs.back().entrySet().stream()
                .collect(Collectors.toMap(Map.Entry::getKey, e -> Long.valueOf(e.getValue()))), areas.back(), supervisors.back()));
    }

    /**
     * The field supervisor a flag belongs to: whoever finished it, or else the only one assigned to the area. With several
     * assigned, nobody is named, so no one is linked to a delay that may not be theirs.
     */
    private static String supervisor(Row row, List<Assigned> assigned) {
        List<String> covering = assigned.stream().filter(a -> row.area().startsWith(a.area())).map(Assigned::userId).distinct().toList();
        if (row.finishedBy() != null) return covering.contains(row.finishedBy()) ? row.finishedBy() : null;
        return covering.size() == 1 ? covering.get(0) : null;
    }

    private static List<Facts.RuleFact> rules(List<Row> all) {
        return all.stream().collect(Collectors.groupingBy(Row::rule, TreeMap::new, Collectors.toList())).entrySet().stream().map(e -> {
            Row newest = e.getValue().get(e.getValue().size() - 1);
            return new Facts.RuleFact(e.getKey(), newest.title(), newest.explanation(), newest.innocentReason(), e.getValue().size(),
                    count(e.getValue(), r -> !r.finished()), count(e.getValue(), r -> r.status().equals("CLOSED")),
                    count(e.getValue(), r -> r.status().equals("DISMISSED")), e.getValue().stream().map(Row::reason)
                    .filter(Objects::nonNull).collect(Collectors.groupingBy(r -> r, TreeMap::new, Collectors.counting())));
        }).toList();
    }

    private static List<Facts.AreaFact> areas(List<Row> all, String scope, Labels labels) {
        // Every area with flags and the wider areas around it, so neighbours can be recognised.
        for (String path : all.stream().map(Row::area).distinct().toList()) {
            for (String p = path; p.length() > scope.length(); p = parent(p)) labels.of(p);
        }
        return labels.back().entrySet().stream().map(e -> new Facts.AreaFact(e.getKey(),
                e.getValue().length() <= scope.length() ? null : labels.of(parent(e.getValue())),
                count(all, r -> r.area().startsWith(e.getValue())))).toList();
    }

    private static List<Facts.SupervisorFact> supervisors(List<Row> all, Map<Long, String> supervisorOf, Labels labels) {
        Map<String, List<Row>> byUser = all.stream().filter(r -> supervisorOf.get(r.id()) != null)
                .collect(Collectors.groupingBy(r -> supervisorOf.get(r.id()), TreeMap::new, Collectors.toList()));
        return byUser.entrySet().stream().map(e -> new Facts.SupervisorFact(labels.of(e.getKey()), e.getValue().size(),
                count(e.getValue(), Row::finished), count(e.getValue(), r -> r.status().equals("DISMISSED")),
                count(e.getValue(), Row::lateReview), count(e.getValue(), Row::lateFinish),
                count(e.getValue(), r -> r.finished() && (r.contact() == null || r.contact().equals("NONE"))))).toList();
    }

    private List<Facts.EarlierInsight> earlier(String scope, Labels areas) {
        return db.sql("""
                SELECT i.*, ARRAY(SELECT DISTINCT rule_id FROM flag WHERE id = ANY(i.flag_ids) ORDER BY 1) AS rules,
                       (SELECT count(*) FROM flag f WHERE starts_with(f.area_path, i.area_path) AND f.detected_at > i.decided_at
                          AND f.rule_id IN (SELECT rule_id FROM flag WHERE id = ANY(i.flag_ids))) AS since
                FROM ai_insight i WHERE starts_with(i.area_path, :scope) AND i.status IN ('ACCEPTED', 'REJECTED')
                ORDER BY i.decided_at DESC, i.id DESC LIMIT :limit""").param("scope", scope).param("limit", EARLIER_INSIGHTS)
                .query((rs, n) -> new Facts.EarlierInsight(rs.getString("type"), rs.getString("title"), areas.of(rs.getString("area_path")),
                        Arrays.asList((String[]) rs.getArray("rules").getArray()), rs.getString("status"), rs.getString("reason_code"),
                        words(rs.getString("note")), rs.getLong("since"))).list();
    }

    /** Supervisors' own words leave the engine only when that is switched on. */
    private String words(String text) {
        return ai.sendNotes() && text != null && !text.isBlank() ? text : null;
    }

    private static Row row(ResultSet rs) throws SQLException {
        return new Row(rs.getLong("id"), rs.getString("rule_id"), rs.getString("title"), rs.getString("explanation"),
                rs.getString("innocent_reason"), rs.getString("severity"), rs.getInt("level"), rs.getString("worker_ref"),
                rs.getString("area_path"), rs.getObject("day", LocalDate.class), rs.getBigDecimal("measured"),
                rs.getBigDecimal("threshold"), rs.getString("status"), time(rs, "event_at"), time(rs, "detected_at"),
                time(rs, "reviewed_at"), time(rs, "finished_at"), rs.getString("finished_by"), rs.getBoolean("late_review"),
                rs.getBoolean("late_finish"), rs.getString("reason_code"), rs.getString("contact_made"), rs.getString("action_type"),
                rs.getString("finding"), rs.getString("outcome"), rs.getString("note"));
    }

    private static Instant time(ResultSet rs, String column) throws SQLException {
        OffsetDateTime t = rs.getObject(column, OffsetDateTime.class);
        return t == null ? null : t.withOffsetSameInstant(ZoneOffset.UTC).toInstant();
    }

    private static Long minutes(Instant from, Instant to) {
        return to == null ? null : Duration.between(from, to).toMinutes();
    }

    private static BigDecimal plain(BigDecimal n) {
        return new BigDecimal(n.stripTrailingZeros().toPlainString());
    }

    private static <T> long count(List<T> list, Predicate<T> test) {
        return list.stream().filter(test).count();
    }

    /** "d1/b1/a1/" gives "d1/b1/". */
    static String parent(String path) {
        return path.substring(0, path.lastIndexOf('/', path.length() - 2) + 1);
    }

    /** Gives each value a label in the order it is first seen: W1, W2, ... */
    private static final class Labels {
        private final String prefix;
        private final Map<String, String> labels = new LinkedHashMap<>();

        Labels(String prefix) {
            this.prefix = prefix;
        }

        String of(String value) {
            return value == null ? null : labels.computeIfAbsent(value, v -> prefix + (labels.size() + 1));
        }

        Map<String, String> back() {
            Map<String, String> back = new LinkedHashMap<>();
            new ArrayList<>(labels.entrySet()).forEach(e -> back.put(e.getValue(), e.getKey()));
            return back;
        }
    }
}
