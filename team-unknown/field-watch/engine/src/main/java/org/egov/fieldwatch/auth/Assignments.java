package org.egov.fieldwatch.auth;

import java.util.List;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** Reads which areas a user supervises, from the assignment table. */
@Repository
class Assignments {
    private final JdbcClient db;

    Assignments(JdbcClient db) {
        this.db = db;
    }

    List<String> areasOf(String userId) {
        return db.sql("SELECT area_path FROM assignment WHERE user_id = ? ORDER BY area_path")
                .param(userId).query(String.class).list();
    }
}
