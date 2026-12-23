package org.egov.fieldwatch.store;

import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/**
 * The flags that one user may read: those of this state, inside one of their areas. Every query about a user's flags starts here, so this
 * check is written once. The parts of SQL below call the flag table f.
 */
@Component
public class FlagScope {
    /** An area path ends with a slash, so "a1/" never matches "a10/". Flags raised before the tenant column existed have none. */
    public static final String VISIBLE = "(f.tenant IS NULL OR f.tenant = :tenant)"
            + " AND EXISTS (SELECT 1 FROM unnest(CAST(:areas AS text[])) AS mine(path) WHERE starts_with(f.area_path, mine.path))";
    public static final String OPEN = "f.status NOT IN ('CLOSED', 'DISMISSED')";
    /** The order of the flag list, so "check first" means the same everywhere. */
    public static final String MOST_URGENT = "array_position(ARRAY['high','medium','low'], f.severity), f.ack_due_at NULLS LAST, f.id";
    /** The rule as it was when it raised the flag. */
    public static final String WITH_RULE = " JOIN rule_version r ON r.rule_id = f.rule_id AND r.version = f.rule_version";
    /** Null when the flag was never dismissed. */
    public static final String DISMISSAL_REASON =
            "(SELECT e.reason_code FROM flag_event e WHERE e.flag_id = f.id AND e.to_status = 'DISMISSED' ORDER BY e.id DESC LIMIT 1)";

    private final JdbcClient db;
    private final String tenant;

    FlagScope(JdbcClient db, FieldWatchProperties properties) {
        this.db = db;
        this.tenant = properties.tenant();
    }

    /** @param sql with {@link #VISIBLE} in it, whose values are filled in here. Without it the query is refused, so the check cannot be forgotten. */
    public JdbcClient.StatementSpec query(String sql, Viewer viewer) {
        if (!sql.contains(VISIBLE)) throw new IllegalArgumentException("A query about a user's flags must check their areas");
        return db.sql(sql).param("tenant", tenant).param("areas", viewer.areaArray());
    }
}
