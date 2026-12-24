package org.egov.fieldwatch.store;

import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/**
 * The flags that one user may read: those of this state and campaign, inside one of their areas. So a user looks down from their own
 * level, never sideways or up. Every query about a user's flags starts here, so this check is written once. The parts of SQL below call
 * the flag table f.
 */
@Component
public class FlagScope {
    /**
     * An area path ends with a slash, so "a1/" never matches "a10/". Flags raised before the tenant column existed have none. An engine
     * without a campaign, as in the tests, raises no flags of its own and shows those that are there.
     */
    public static final String VISIBLE = "(f.tenant IS NULL OR f.tenant = :tenant) AND (:campaign = '' OR f.campaign = :campaign)"
            + " AND EXISTS (SELECT 1 FROM unnest(CAST(:areas AS text[])) AS mine(path) WHERE starts_with(f.area_path, mine.path))";
    private static final String FIELD_SUPERVISOR = "EXISTS (SELECT 1 FROM unnest(CAST(:ownPaths AS text[]), CAST(:ownLevels AS int[])) AS own(path, level)"
            + " WHERE starts_with(f.area_path, own.path) AND own.level = 1)";
    /**
     * The flags a user can open: a field supervisor all of their own, everyone above them only those that were reported. The same check as
     * {@link Viewer#canRead}. Counts of the whole area, as on the scoreboard and in the daily summary, use {@link #VISIBLE}.
     */
    public static final String READABLE = VISIBLE + " AND (f.level > 1 OR " + FIELD_SUPERVISOR + ")";
    /** The flag is not reported yet and the user is its field supervisor, so they may decide on it. The same check as {@link Viewer#canAct}. */
    public static final String MINE = "(f.level = 1 AND " + FIELD_SUPERVISOR + ")";
    public static final String OPEN = "f.status NOT IN ('CLOSED', 'DISMISSED')";
    /** The order of the flag list, so "check first" means the same everywhere. What the user can still decide on comes first. */
    public static final String MOST_URGENT = MINE + " DESC, array_position(ARRAY['high','medium','low'], f.severity), f.ack_due_at NULLS LAST, f.id";
    /** The rule as it was when it raised the flag. */
    public static final String WITH_RULE = " JOIN rule_version r ON r.rule_id = f.rule_id AND r.version = f.rule_version";
    /** Null when the flag was never dismissed. */
    public static final String DISMISSAL_REASON =
            "(SELECT e.reason_code FROM flag_event e WHERE e.flag_id = f.id AND e.to_status = 'DISMISSED' ORDER BY e.id DESC LIMIT 1)";
    /** Null when we have no name for the worker of a flag. Only the demo team has names, because HCM's records come to us without them. */
    public static final String WORKER_NAME = "(SELECT t.user_id FROM team_worker t WHERE t.worker_ref = f.worker_ref)";

    private final JdbcClient db;
    private final String tenant;
    private final String campaign;

    FlagScope(JdbcClient db, FieldWatchProperties properties) {
        this.db = db;
        this.tenant = properties.tenant();
        this.campaign = properties.campaign() == null ? "" : properties.campaign();
    }

    /** @param sql with {@link #VISIBLE} in it, whose values are filled in here. Without it the query is refused, so the check cannot be forgotten. */
    public JdbcClient.StatementSpec query(String sql, Viewer viewer) {
        if (!sql.contains(VISIBLE)) throw new IllegalArgumentException("A query about a user's flags must check their areas");
        return db.sql(sql).param("tenant", tenant).param("campaign", campaign).param("areas", viewer.areaArray())
                .param("ownPaths", viewer.assignments().stream().map(Viewer.Area::path).toArray(String[]::new))
                .param("ownLevels", viewer.assignments().stream().map(Viewer.Area::level).toArray(Integer[]::new));
    }
}
