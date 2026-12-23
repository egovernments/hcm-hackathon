package org.egov.fieldwatch.ai;

import static org.egov.fieldwatch.store.FlagScope.DISMISSAL_REASON;
import static org.egov.fieldwatch.store.FlagScope.MOST_URGENT;
import static org.egov.fieldwatch.store.FlagScope.OPEN;
import static org.egov.fieldwatch.store.FlagScope.VISIBLE;
import static org.egov.fieldwatch.store.FlagScope.WITH_RULE;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import lombok.RequiredArgsConstructor;
import org.egov.fieldwatch.ai.Asker.FlagRow;
import org.egov.fieldwatch.ai.Asker.Found;
import org.egov.fieldwatch.ai.Asker.GroupRow;
import org.egov.fieldwatch.ai.Asker.Search;
import org.egov.fieldwatch.ai.QuestionModel.RuleName;
import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.store.FlagScope;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** The only lookups that a question can start. They read the flags the user may see, as the flag list does, and never change anything. */
@Repository
@RequiredArgsConstructor
class FlagLookup {
    /** Flags named with each group. In SQL the colon of the slice needs spaces, or it is read as a parameter. */
    private static final int SAMPLE = 12;

    private final JdbcClient db;
    private final FlagScope scope;

    /** The rules a question can be about: those with a flag, and those that run now. Each with its newest title. */
    List<RuleName> rules() {
        return db.sql("""
                SELECT DISTINCT ON (rule_id) rule_id, body->>'title' AS title FROM rule_version r
                WHERE status IN ('ACTIVE', 'PAUSED') OR EXISTS (SELECT 1 FROM flag f WHERE f.rule_id = r.rule_id AND f.rule_version = r.version)
                ORDER BY rule_id, version DESC LIMIT 200""").query((rs, n) -> new RuleName(rs.getString("rule_id"), rs.getString("title"))).list();
    }

    /** Every part of every area path in the user's areas. */
    List<String> places(Viewer viewer) {
        return scope.query("SELECT DISTINCT part FROM flag f CROSS JOIN LATERAL unnest(string_to_array(f.area_path, '/')) AS part WHERE part <> '' AND "
                + VISIBLE, viewer).query(String.class).list();
    }

    /** The newest day with flags. In a replay the clock can stand later than the last record. */
    Optional<LocalDate> newestDay(Viewer viewer) {
        return scope.query("SELECT max(f.day) FROM flag f WHERE " + VISIBLE, viewer).query(LocalDate.class).optional();
    }

    Found flags(Search search, Viewer viewer) {
        long[] total = {0}; // every row brings the count of all rows, so one query is enough
        List<FlagRow> rows = select("""
                SELECT f.id, f.severity, f.status, f.level, f.worker_ref, f.area_path, f.day, f.measured, f.threshold, r.body->>'title' AS title,
                       r.body->>'innocent_reason' AS innocent_reason, count(*) OVER () AS total FROM flag f""" + WITH_RULE,
                " ORDER BY (" + OPEN + ") DESC, " + MOST_URGENT, search, viewer).query((rs, n) -> {
                    total[0] = rs.getLong("total");
                    return new FlagRow(rs.getLong("id"), rs.getString("title"), rs.getString("severity"), rs.getString("status"), rs.getInt("level"),
                            rs.getString("worker_ref"), rs.getString("area_path"), rs.getObject("day", LocalDate.class), rs.getBigDecimal("measured"),
                            rs.getBigDecimal("threshold"), rs.getString("innocent_reason"));
                }).list();
        return new Found(total[0], total[0], rows, List.of());
    }

    Found groups(Search search, Viewer viewer) {
        String name = switch (search.show()) {
            case WORKERS -> "f.worker_ref";
            case AREAS -> "f.area_path";
            case PROBLEMS -> "r.body->>'title'";
            default -> DISMISSAL_REASON;
        };
        long[] totals = {0, 0};
        List<GroupRow> rows = select("SELECT g.name, count(*) AS flags, count(*) FILTER (WHERE " + OPEN + ") AS open, count(*) FILTER (WHERE f.severity = 'high') AS high,"
                + " array_agg(DISTINCT r.body->>'title') AS titles, (array_agg(f.id ORDER BY f.day DESC, f.id))[1 : " + SAMPLE + "] AS ids,"
                + " count(*) OVER () AS all_groups, sum(count(*)) OVER () AS all_flags"
                + " FROM flag f" + WITH_RULE + " JOIN LATERAL (SELECT " + name + " AS name) g ON g.name IS NOT NULL",
                " GROUP BY g.name ORDER BY flags DESC, high DESC, g.name", search, viewer).query((rs, n) -> {
                    totals[0] = rs.getLong("all_groups");
                    totals[1] = rs.getLong("all_flags");
                    return new GroupRow(rs.getString("name"), rs.getLong("flags"), rs.getLong("open"), rs.getLong("high"),
                            List.of((String[]) array(rs, "titles")), List.of((Long[]) array(rs, "ids")));
                }).list();
        return new Found(totals[0], totals[1], List.of(), rows);
    }

    private static Object array(ResultSet rs, String column) throws SQLException {
        return rs.getArray(column).getArray();
    }

    /** Workers and parts of an area are only asked about in words. Everything else is the flag list's own filter. */
    private JdbcClient.StatementSpec select(String columns, String order, Search search, Viewer viewer) {
        Map<String, Object> params = new HashMap<>(Map.of("limit", search.limit()));
        String where = " WHERE " + VISIBLE + search.filter().conditions(params);
        if (!search.workers().isEmpty()) {
            where += " AND lower(f.worker_ref) IN (:workers)";
            params.put("workers", lower(search.workers()));
        }
        if (!search.areas().isEmpty()) {
            where += " AND EXISTS (SELECT 1 FROM unnest(CAST(:places AS text[])) AS p(place) WHERE strpos('/' || lower(f.area_path), '/' || p.place || '/') > 0)";
            params.put("places", lower(search.areas()).toArray(String[]::new));
        }
        return scope.query(columns + where + order + " LIMIT :limit", viewer).params(params);
    }

    private static List<String> lower(List<String> values) {
        return values.stream().map(v -> v.toLowerCase(Locale.ROOT)).toList();
    }
}
