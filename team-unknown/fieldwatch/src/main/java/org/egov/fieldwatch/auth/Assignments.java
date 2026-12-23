package org.egov.fieldwatch.auth;

import java.util.List;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** Reads which areas a user supervises, from the assignment table. */
@Repository
public class Assignments {
    private final JdbcClient db;

    Assignments(JdbcClient db) {
        this.db = db;
    }

    public List<Viewer.Area> of(String userId) {
        return db.sql("SELECT area_path, level FROM assignment WHERE user_id = ? ORDER BY area_path, level")
                .param(userId).query((rs, n) -> new Viewer.Area(rs.getString(1), rs.getInt(2))).list();
    }
}
