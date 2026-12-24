package org.egov.fieldwatch.engine;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.time.Duration;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.core.NestedRuntimeException;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.simple.JdbcClient;

/** What every signal file can rely on when it reads HCM. */
class HcmDatabaseTest {
    private EmbeddedPostgres postgres;
    private HcmDatabase hcm;

    @BeforeEach
    void start() throws IOException {
        postgres = EmbeddedPostgres.start();
        JdbcClient.create(postgres.getPostgresDatabase()).sql("""
                CREATE SCHEMA aa;
                CREATE TABLE aa.project_task (tenantid text, createdby text);
                INSERT INTO aa.project_task VALUES ('aa', 'u1'), ('aa', 'u1'), ('aa', 'u2'), ('aa', 'u3'), ('bb', 'u4')""").update();
        hcm = TestHcm.over(postgres);
    }

    @AfterEach
    void stop() throws IOException {
        hcm.close();
        postgres.close();
    }

    @Test
    void aWorkersIdLeavesTheDatabaseOnlyAsAHash() {
        assertThat(hcm.rows("SELECT worker_ref(t.createdby) AS worker, count(*) AS records FROM project_task t WHERE createdby = 'u1' GROUP BY 1", 1, Map.of()))
                .singleElement().asString().matches("\\{\"worker\":\"W-[0-9A-F]{10}\",\"records\":2}");
    }

    /** Late records of the day before are read with that day's times. Afterwards the loaded day counts again, also after an error. */
    @Test
    void readsAboutAnotherDay() {
        LocalDate loaded = hcm.day(), before = loaded.minusDays(1);
        List<Object> seen = new ArrayList<>();
        assertThatThrownBy(() -> hcm.about(before, () -> {
            seen.addAll(hcm.query("SELECT :day_start AS at", (rs, n) -> rs.getLong("at")));
            throw new IllegalStateException("away");
        })).hasMessage("away");
        assertThat(seen).containsExactly(hcm.timesOf(before).get("day_start"));
        assertThat(hcm.day()).isEqualTo(loaded);
    }

    @Test
    void readsAFewAccountsAtATime() {
        String sql = "SELECT count(*) AS accounts FROM unnest(:accounts) AS account(id)";
        assertThat(hcm.rows(sql, 2, Map.of())).containsExactly("{\"accounts\":2}", "{\"accounts\":1}");
        assertThat(hcm.rows(sql, HcmDatabase.ALL, Map.of())).containsExactly("{\"accounts\":3}");
    }

    @Test
    void aSignalFileCannotChangeData() {
        hcm.rest = Duration.ZERO;
        assertThatThrownBy(() -> hcm.rows("WITH gone AS (DELETE FROM project_task RETURNING 1) SELECT * FROM gone", 1, Map.of()))
                .isInstanceOf(NestedRuntimeException.class);
        assertThatThrownBy(() -> hcm.rows("SELECT 1) AS found; DELETE FROM project_task; SELECT to_json(x) FROM (SELECT 1", 1, Map.of()))
                .isInstanceOf(NestedRuntimeException.class);
        assertThat(hcm.rows("SELECT count(*) AS records FROM project_task", 1, Map.of())).containsExactly("{\"records\":5}");
    }

    @Test
    void aFailedReadGivesTheSharedDatabaseARest() {
        assertThat(hcm.query("SELECT 1", (rs, n) -> n)).hasSize(1);
        assertThatThrownBy(() -> hcm.query("SELECT nothing", (rs, n) -> n)).isInstanceOf(DataAccessException.class);
        assertThatThrownBy(() -> hcm.query("SELECT 1", (rs, n) -> n)).hasMessageContaining("waiting");
    }
}
