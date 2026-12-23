package org.egov.fieldwatch.ai;

import static org.egov.fieldwatch.store.FlagScope.DISMISSAL_REASON;
import static org.egov.fieldwatch.store.FlagScope.MOST_URGENT;
import static org.egov.fieldwatch.store.FlagScope.OPEN;
import static org.egov.fieldwatch.store.FlagScope.VISIBLE;
import static org.egov.fieldwatch.store.FlagScope.WITH_RULE;
import static org.egov.fieldwatch.store.FlagScope.WORKER_NAME;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDate;
import java.time.ZoneOffset;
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
import org.egov.fieldwatch.ai.QuestionModel.Show;
import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.config.Limits;
import org.egov.fieldwatch.engine.CampaignDay;
import org.egov.fieldwatch.store.FlagScope;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** The only lookups that a question can start. They read the flags the user may see, as the flag list does, and never change anything. */
@Repository
@RequiredArgsConstructor
class FlagLookup {
    /** Flags named with each group. In SQL the colon of the slice needs spaces, or it is read as a parameter. */

    /** What the user sees for a worker, and may ask about. */
    private static final String WORKER = "coalesce(" + WORKER_NAME + ", f.worker_ref)";
    /** Past the time to start or to finish. */
    private static final String OVERDUE = "LEAST(f.ack_due_at, f.close_due_at) <= :now";
    /** The areas that the question names, as p. */
    private static final String ASKED = "FROM unnest(CAST(:places AS text[])) AS p(place) WHERE strpos('/' || lower(f.area_path), '/' || p.place || '/') > 0";
    /** The area of a flag one level below the area that was asked about. Without one: the user's own area, or one level below when it is the only one. */
    private static final String ONE_DOWN = "SELECT left(f.area_path, b.base) || CASE WHEN length(f.area_path) > b.base"
            + " AND (cardinality(CAST(:areas AS text[])) = 1 OR cardinality(CAST(:places AS text[])) > 0)"
            + " THEN split_part(substr(f.area_path, b.base + 1), '/', 1) || '/' ELSE '' END AS name"
            + " FROM (SELECT coalesce((SELECT max(strpos('/' || lower(f.area_path), '/' || p.place || '/') + length(p.place)) " + ASKED + "),"
            + " (SELECT max(length(own.path)) FROM unnest(CAST(:areas AS text[])) AS own(path) WHERE starts_with(f.area_path, own.path))) AS base) b";
    /** The supervisors of a flag who are below the user, by the user's own level in that area. Without a named area only the next level. */
    private static final String BELOW = "SELECT DISTINCT a.user_id AS name FROM assignment a"
            + " JOIN unnest(CAST(:ownPaths AS text[]), CAST(:ownLevels AS int[])) AS own(path, level) ON starts_with(a.area_path, own.path) AND a.level < own.level"
            + " WHERE starts_with(f.area_path, a.area_path) AND a.user_id <> :user AND (a.level = own.level - 1 OR cardinality(CAST(:places AS text[])) > 0)";

    private final JdbcClient db;
    private final FlagScope scope;
    private final CampaignDay day;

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

    /** The names of the workers in the user's areas, as far as we have them. */
    List<String> workerNames(Viewer viewer) {
        return scope.query("SELECT DISTINCT worker FROM flag f CROSS JOIN LATERAL " + WORKER_NAME + " AS named(worker) WHERE worker IS NOT NULL AND "
                + VISIBLE, viewer).query(String.class).list();
    }

    /** The newest day with flags. In a replay the clock can stand later than the last record. */
    Optional<LocalDate> newestDay(Viewer viewer) {
        return scope.query("SELECT max(f.day) FROM flag f WHERE " + VISIBLE, viewer).query(LocalDate.class).optional();
    }

    /** What there is to ask about now. */
    ReadyMade.Now now(Viewer viewer) {
        return scope.query("SELECT count(*) FILTER (WHERE m.open AND m.late) AS overdue, count(*) FILTER (WHERE m.status = 'DISMISSED') AS dismissed,"
                + " count(DISTINCT m.area) FILTER (WHERE m.open) AS areas, count(DISTINCT m.day) AS days,"
                + " mode() WITHIN GROUP (ORDER BY m.worker) FILTER (WHERE m.open) AS worker, mode() WITHIN GROUP (ORDER BY m.rule_id) FILTER (WHERE m.open) AS rule,"
                + " mode() WITHIN GROUP (ORDER BY m.area) FILTER (WHERE m.open) AS area"
                + " FROM (SELECT " + WORKER + " AS worker, f.rule_id, f.day, f.status, " + OPEN + " AS open, " + OVERDUE + " AS late, (" + ONE_DOWN + ") AS area FROM flag f WHERE "
                + VISIBLE + ") m", viewer).param("places", new String[0]).param("now", day.now().atOffset(ZoneOffset.UTC))
                .query((rs, n) -> new ReadyMade.Now(rs.getLong("overdue"), rs.getLong("dismissed"), rs.getLong("areas"), rs.getLong("days"),
                        rs.getString("worker"), rs.getString("rule"), rs.getString("area"))).single();
    }

    Found flags(Search search, Viewer viewer) {
        long[] total = {0}; // every row brings the count of all rows, so one query is enough
        List<FlagRow> rows = select("""
                SELECT f.id, f.severity, f.status, f.level, f.worker_ref, """ + WORKER_NAME + """
                 AS worker_name, f.area_path, f.day, f.measured, f.threshold, r.body->>'title' AS title,
                       r.body->>'innocent_reason' AS innocent_reason, count(*) OVER () AS total FROM flag f""" + WITH_RULE,
                " ORDER BY " + order(search), search, viewer).query((rs, n) -> {
                    total[0] = rs.getLong("total");
                    return new FlagRow(rs.getLong("id"), rs.getString("title"), rs.getString("severity"), rs.getString("status"), rs.getInt("level"),
                            rs.getString("worker_ref"), rs.getString("worker_name"), rs.getString("area_path"), rs.getObject("day", LocalDate.class),
                            rs.getBigDecimal("measured"),
                            rs.getBigDecimal("threshold"), rs.getString("innocent_reason"));
                }).list();
        return new Found(total[0], total[0], rows, List.of());
    }

    Found groups(Search search, Viewer viewer) {
        String name = switch (search.show()) {
            case WORKERS -> "SELECT " + WORKER + " AS name";
            case AREAS -> "SELECT f.area_path AS name";
            case SUBAREAS -> ONE_DOWN;
            case SUPERVISORS -> BELOW;
            case PROBLEMS -> "SELECT r.body->>'title' AS name";
            case DAYS -> "SELECT CAST(f.day AS text) AS name";
            case STATUSES -> "SELECT f.status AS name";
            case SEVERITIES -> "SELECT f.severity AS name";
            default -> "SELECT " + DISMISSAL_REASON + " AS name";
        };
        long[] totals = {0, 0};
        List<GroupRow> rows = select("SELECT g.name, count(*) AS flags, count(*) FILTER (WHERE " + OPEN + ") AS open, count(*) FILTER (WHERE f.severity = 'high') AS high,"
                + " count(*) FILTER (WHERE " + OPEN + " AND " + OVERDUE + ") AS overdue,"
                + " array_agg(DISTINCT r.body->>'title') AS titles, (array_agg(f.id ORDER BY f.day DESC, f.id))[1 : " + Limits.current().ai().lookupSample() + "] AS ids,"
                + " count(*) OVER () AS all_groups, sum(count(*)) OVER () AS all_flags"
                + " FROM flag f" + WITH_RULE + " JOIN LATERAL (" + name + ") g ON g.name IS NOT NULL",
                " GROUP BY g.name ORDER BY " + order(search), search, viewer).query((rs, n) -> {
                    totals[0] = rs.getLong("all_groups");
                    totals[1] = rs.getLong("all_flags");
                    return new GroupRow(rs.getString("name"), rs.getLong("flags"), rs.getLong("open"), rs.getLong("high"), rs.getLong("overdue"),
                            List.of((String[]) array(rs, "titles")), List.of((Long[]) array(rs, "ids")));
                }).list();
        return new Found(totals[0], totals[1], List.of(), rows);
    }

    private static Object array(ResultSet rs, String column) throws SQLException {
        return rs.getArray(column).getArray();
    }

    private static String order(Search search) {
        if (search.show() == Show.FLAGS) {
            return switch (search.sort()) {
                case NEWEST -> "f.event_at DESC, f.id DESC";
                case OLDEST -> "f.event_at, f.id";
                case LARGEST -> "abs(f.measured - f.threshold) / greatest(abs(f.threshold), 1) DESC, " + MOST_URGENT;
                default -> "(" + OPEN + ") DESC, " + MOST_URGENT;
            };
        }
        return switch (search.sort()) {
            case NEWEST -> "max(f.day) DESC, g.name";
            case OLDEST -> "min(f.day), g.name";
            case FEWEST -> "flags, g.name";
            default -> switch (search.show()) {
                case DAYS -> "g.name DESC";
                case SUPERVISORS -> "overdue DESC, open DESC, g.name";
                default -> "flags DESC, high DESC, g.name";
            };
        };
    }

    /** What only a question filters by. Everything else is the flag list's own filter. */
    private JdbcClient.StatementSpec select(String columns, String order, Search search, Viewer viewer) {
        Map<String, Object> params = new HashMap<>(Map.of("limit", search.limit(), "now", day.now().atOffset(ZoneOffset.UTC), "user", viewer.userId(),
                "places", lower(search.areas()).toArray(String[]::new), "ownPaths", viewer.assignments().stream().map(Viewer.Area::path).toArray(String[]::new),
                "ownLevels", viewer.assignments().stream().map(Viewer.Area::level).toArray(Integer[]::new)));
        String where = " WHERE " + VISIBLE + search.filter().conditions(params);
        if (!search.workers().isEmpty()) {
            where += " AND (lower(f.worker_ref) IN (:workers) OR lower(" + WORKER_NAME + ") IN (:workers))";
            params.put("workers", lower(search.workers()));
        }
        if (!search.areas().isEmpty()) where += " AND EXISTS (SELECT 1 " + ASKED + ")";
        if (search.overdue()) where += " AND " + OPEN + " AND " + OVERDUE;
        return scope.query(columns + where + order + " LIMIT :limit", viewer).params(params);
    }

    private static List<String> lower(List<String> values) {
        return values.stream().map(v -> v.toLowerCase(Locale.ROOT)).toList();
    }
}
