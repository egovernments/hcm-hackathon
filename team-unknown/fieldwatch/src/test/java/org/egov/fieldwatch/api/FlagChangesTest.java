package org.egov.fieldwatch.api;

import org.egov.fieldwatch.TestSettings;
import static org.assertj.core.api.Assertions.assertThat;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Statement;
import org.egov.fieldwatch.api.FlagChanges.Message;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;

class FlagChangesTest {
    private static void change(Connection connection, long flag, String action) throws SQLException {
        try (Statement statement = connection.createStatement()) {
            statement.executeUpdate("INSERT INTO flag_event (flag_id, action) VALUES (" + flag + ", '" + action + "')");
        }
    }

    @Test
    void aChangeThatIsSavedLateIsNotMissed() throws Exception {
        try (EmbeddedPostgres postgres = EmbeddedPostgres.start()) {
            JdbcClient db = JdbcClient.create(postgres.getPostgresDatabase());
            db.sql("CREATE TABLE flag (id bigint, area_path text, level int, status text, row_version int); "
                    + "CREATE TABLE flag_event (id bigserial, flag_id bigint, action text); "
                    + "INSERT INTO flag VALUES (1, 'd1/', 1, 'NEW', 1), (2, 'd1/', 2, 'NEW', 1), (3, 'd1/', 1, 'NEW', 1); "
                    + "INSERT INTO flag_event (flag_id, action) VALUES (3, 'RAISED')").update();
            FlagChanges changes = new FlagChanges(db, TestSettings.get("fieldwatch.live.look-back", Integer.class));
            changes.startFromNow();
            assertThat(changes.next()).isEmpty();
            try (Connection slow = postgres.getPostgresDatabase().getConnection(); Connection fast = postgres.getPostgresDatabase().getConnection()) {
                slow.setAutoCommit(false);
                change(slow, 1, "START_REVIEW"); // takes the lower id, but is saved second
                change(fast, 2, "ESCALATED");
                assertThat(changes.next()).extracting(c -> c.message().id()).containsExactly(2L);
                slow.commit();
            }
            assertThat(changes.next()).extracting(c -> c.message().id()).containsExactly(1L);
            assertThat(changes.next()).isEmpty();
        }
    }

    @Test
    void severalChangesOfOneFlagBecomeOneMessage() {
        Message created = new Message(1, "created", "NEW", 1), escalated = new Message(1, "escalated", "NEW", 1), updated = new Message(1, "updated", "IN_REVIEW", 2);
        assertThat(created.then(escalated).then(updated)).isEqualTo(new Message(1, "created", "IN_REVIEW", 2));
        assertThat(updated.then(escalated)).isEqualTo(escalated);
        assertThat(escalated.then(updated)).isEqualTo(new Message(1, "escalated", "IN_REVIEW", 2));
    }
}
