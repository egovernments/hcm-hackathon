package org.egov.fieldwatch.api;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Optional;
import lombok.RequiredArgsConstructor;
import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.store.FlagScope;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
@RequiredArgsConstructor
class PenaltyRepository {
    record Target(String areaPath, int level) {}

    private final JdbcClient db;
    private final FlagScope scope;

    /** The flag, also when it is not reported yet. Empty when it lies outside the viewer's areas. */
    Optional<Target> target(long flagId, Viewer viewer) {
        return scope.query("SELECT f.area_path, f.level FROM flag f WHERE f.id = :id AND " + FlagScope.VISIBLE, viewer).param("id", flagId)
                .query((rs, n) -> new Target(rs.getString("area_path"), rs.getInt("level"))).optional();
    }

    /**
     * The field supervisor of the flag's area: whoever has the smallest area around it. When two share that area, the one who worked on the
     * flag last, or else the first by user id.
     */
    Optional<String> fieldSupervisor(long flagId, String areaPath) {
        return db.sql("""
                SELECT a.user_id FROM assignment a WHERE a.level = 1 AND starts_with(:area, a.area_path)
                ORDER BY length(a.area_path) DESC,
                         (SELECT max(e.id) FROM flag_event e WHERE e.flag_id = :id AND e.actor = a.user_id) DESC NULLS LAST, a.user_id LIMIT 1""")
                .param("id", flagId).param("area", areaPath).query(String.class).optional();
    }

    /** False when the flag has a penalty already, also when two people give one at the same moment. */
    boolean save(long flagId, String supervisor, String givenBy, Instant at, String comments) {
        return db.sql("INSERT INTO penalty (flag_id, supervisor_id, given_by, given_at, comments) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING")
                .params(flagId, supervisor, givenBy, at.atOffset(ZoneOffset.UTC), comments).update() == 1;
    }

    Optional<Dto.Penalty> find(long flagId) {
        return db.sql("SELECT * FROM penalty WHERE flag_id = ?").param(flagId).query((rs, n) -> new Dto.Penalty(flagId, rs.getString("supervisor_id"),
                rs.getString("given_by"), rs.getObject("given_at", OffsetDateTime.class).toInstant(), rs.getString("comments"))).optional();
    }
}
