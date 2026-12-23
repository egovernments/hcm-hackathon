package org.egov.fieldwatch.ai;

import java.sql.Array;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDate;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** The only lookups that a question can start. They read this state's flags in the user's own areas, as the flag list does, and never change anything. */
@Repository
class FlagLookup {
    private static final String IN_AREAS =
            " WHERE (f.tenant IS NULL OR f.tenant = :tenant) AND EXISTS (SELECT 1 FROM unnest(CAST(:areas AS text[])) AS a(path) WHERE starts_with(f.area_path, a.path))";
    private static final String RULE = " JOIN rule_version r ON r.rule_id = f.rule_id AND r.version = f.rule_version";
    private static final String REASON = " JOIN LATERAL (SELECT reason_code FROM flag_event WHERE flag_id = f.id"
            + " AND to_status = 'DISMISSED' ORDER BY id DESC LIMIT 1) why ON why.reason_code IS NOT NULL";
    private static final int SAMPLE = 12;

    private final JdbcClient db;
    private final String tenant;

    FlagLookup(JdbcClient db, FieldWatchProperties properties) {
        this.db = db;
        this.tenant = properties.tenant();
    }

    /** The rules a question can be about: those with a flag, and those that run now. Each with its newest title. */
    List<QuestionModel.RuleName> rules() {
        return db.sql("""
                SELECT DISTINCT ON (rule_id) rule_id, body->>'title' AS title FROM rule_version r
                WHERE status IN ('ACTIVE', 'PAUSED') OR EXISTS (SELECT 1 FROM flag f WHERE f.rule_id = r.rule_id AND f.rule_version = r.version)
                ORDER BY rule_id, version DESC LIMIT 200""").query((rs, n) -> new QuestionModel.RuleName(rs.getString("rule_id"), rs.getString("title"))).list();
    }

    /** Every part of every area path in the user's areas. */
    List<String> places(Viewer viewer) {
        return db.sql("SELECT DISTINCT part FROM flag f CROSS JOIN LATERAL unnest(string_to_array(f.area_path, '/')) AS part"
                + IN_AREAS + " AND part <> ''").param("tenant", tenant).param("areas", viewer.areaArray()).query(String.class).list();
    }

    /** The newest day with flags. In a replay the clock can stand later than the last record. */
    Optional<LocalDate> newestDay(Viewer viewer) {
        return Optional.ofNullable(db.sql("SELECT max(f.day) AS newest FROM flag f" + IN_AREAS).param("tenant", tenant).param("areas", viewer.areaArray())
                .query((rs, n) -> new LocalDate[] {rs.getObject("newest", LocalDate.class)}).single()[0]);
    }

    Asker.Found flags(Asker.Search search, Viewer viewer) {
        Map<String, Object> params = params(search, viewer);
        String where = where(search, params);
        long total = db.sql("SELECT count(*) FROM flag f" + where).params(params).query(Long.class).single();
        params.put("limit", search.limit());
        List<Asker.FlagRow> rows = db.sql("""
                SELECT f.id, f.severity, f.status, f.level, f.worker_ref, f.area_path, f.day, f.measured, f.threshold,
                       r.body->>'title' AS title, r.body->>'innocent_reason' AS innocent_reason FROM flag f""" + RULE + where + """
                 ORDER BY f.status IN ('CLOSED', 'DISMISSED'), array_position(ARRAY['high','medium','low'], f.severity),
                          f.level DESC, f.day DESC, f.id
                LIMIT :limit""").params(params).query((rs, n) -> new Asker.FlagRow(rs.getLong("id"), rs.getString("title"),
                rs.getString("severity"), rs.getString("status"), rs.getInt("level"), rs.getString("worker_ref"), rs.getString("area_path"),
                rs.getObject("day", LocalDate.class), rs.getBigDecimal("measured"), rs.getBigDecimal("threshold"),
                rs.getString("innocent_reason"))).list();
        return new Asker.Found(total, total, rows, List.of());
    }

    Asker.Found groups(Asker.Search search, Viewer viewer) {
        Map<String, Object> params = params(search, viewer);
        String key = switch (search.show()) {
            case WORKERS -> "f.worker_ref";
            case AREAS -> "f.area_path";
            case PROBLEMS -> "r.body->>'title'";
            default -> "why.reason_code";
        };
        boolean reasons = search.show() == QuestionModel.Show.DISMISSAL_REASONS;
        String from = " FROM flag f" + RULE + (reasons ? REASON : "") + where(search, params) + " AND " + key + " IS NOT NULL";
        params.put("limit", search.limit());
        List<Asker.GroupRow> rows = db.sql("SELECT " + key + " AS name, count(*) AS flags," + """
                 count(*) FILTER (WHERE f.severity = 'high') AS high,
                       count(*) FILTER (WHERE f.status NOT IN ('CLOSED', 'DISMISSED')) AS open,
                       array_agg(DISTINCT r.body->>'title') AS titles, array_agg(f.id ORDER BY f.day DESC, f.id) AS ids""" + from
                + " GROUP BY 1 ORDER BY flags DESC, high DESC, name LIMIT :limit").params(params)
                .query((rs, n) -> new Asker.GroupRow(rs.getString("name"), rs.getLong("flags"), rs.getLong("open"), rs.getLong("high"),
                        Arrays.asList((String[]) array(rs, "titles")), Arrays.stream((Long[]) array(rs, "ids")).limit(SAMPLE).toList())).list();
        params.remove("limit");
        long groups = db.sql("SELECT count(DISTINCT " + key + ")" + from).params(params).query(Long.class).single();
        long flags = db.sql("SELECT count(*)" + from).params(params).query(Long.class).single();
        return new Asker.Found(groups, flags, List.of(), rows);
    }

    private static Object array(ResultSet rs, String column) throws SQLException {
        Array array = rs.getArray(column);
        return array.getArray();
    }

    private Map<String, Object> params(Asker.Search search, Viewer viewer) {
        Map<String, Object> params = new HashMap<>();
        params.put("tenant", tenant);
        params.put("areas", viewer.areaArray());
        params.put("today", search.today());
        return params;
    }

    private static String where(Asker.Search s, Map<String, Object> params) {
        StringBuilder sql = new StringBuilder(IN_AREAS).append(" AND f.day <= :today");
        sql.append(switch (s.state()) {
            case ANY -> "";
            case OPEN -> " AND f.status NOT IN ('CLOSED', 'DISMISSED')";
            case NOT_STARTED -> " AND f.status = 'NEW'";
            case IN_REVIEW -> " AND f.status = 'IN_REVIEW'";
            case CONFIRMED -> " AND f.status IN ('VALIDATED', 'ACTION', 'CLOSED')";
            case CLOSED -> " AND f.status = 'CLOSED'";
            case DISMISSED -> " AND f.status = 'DISMISSED'";
        });
        if (s.escalated()) sql.append(" AND f.level > 1");
        if (s.severity() != QuestionModel.Severity.ANY) add(sql, params, " AND f.severity = :severity", "severity", s.severity().name().toLowerCase(Locale.ROOT));
        if (!s.rules().isEmpty()) add(sql, params, " AND f.rule_id IN (:rules)", "rules", s.rules().stream().map(QuestionModel.RuleName::rule).toList());
        if (s.days() > 0) add(sql, params, " AND f.day > :today - CAST(:days AS integer)", "days", s.days());
        if (!s.flags().isEmpty()) add(sql, params, " AND f.id IN (:flags)", "flags", s.flags());
        if (!s.workers().isEmpty()) add(sql, params, " AND lower(f.worker_ref) IN (:workers)", "workers", lower(s.workers()));
        if (!s.areas().isEmpty()) {
            add(sql, params, " AND EXISTS (SELECT 1 FROM unnest(CAST(:places AS text[])) AS p(place) "
                    + "WHERE strpos('/' || lower(f.area_path), '/' || p.place || '/') > 0)", "places", lower(s.areas()).toArray(String[]::new));
        }
        return sql.toString();
    }

    private static void add(StringBuilder sql, Map<String, Object> params, String clause, String name, Object value) {
        sql.append(clause);
        params.put(name, value);
    }

    private static List<String> lower(List<String> values) {
        return values.stream().map(v -> v.toLowerCase(Locale.ROOT)).toList();
    }
}
