package org.egov.fieldwatch.engine;

import static org.assertj.core.api.Assertions.assertThat;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;

/** Reads when each worker's records reached a small made-up HCM database. The campaign day is 15 January. */
class SyncSourceTest {
    private static final ZoneId ZONE = ZoneId.of("Asia/Kolkata");
    private static EmbeddedPostgres postgres;
    private static HcmDatabase hcm;
    private static Map<String, SyncSource.Worker> workers;

    @BeforeAll
    static void start() throws IOException {
        postgres = EmbeddedPostgres.start();
        JdbcClient admin = JdbcClient.create(postgres.getPostgresDatabase());
        admin.sql("""
                CREATE TABLE boundary_relationship (tenantid text, hierarchytype text, code text, ancestralmaterializedpath text);
                CREATE SCHEMA aa;
                CREATE TABLE aa.eg_cm_campaign_details (tenantid text, campaignnumber text, projectid text, hierarchytype text);
                CREATE TABLE aa.project (id text, tenantid text, projecthierarchy text);
                CREATE TABLE aa.project_address (projectid text, boundary text);
                CREATE TABLE aa.project_task (tenantid text, projectid text, status text, clientcreatedby text,
                    projectbeneficiaryclientreferenceid text, clientcreatedtime bigint, createdtime bigint,
                    createdby text GENERATED ALWAYS AS (clientcreatedby) STORED);
                INSERT INTO boundary_relationship VALUES ('aa', 'ADMIN', 'v1', 'c|s1|d1|b1'), ('aa', 'ADMIN', 'v2', 'c|s1|d1|b1');
                INSERT INTO aa.eg_cm_campaign_details VALUES ('aa', 'CMP-1', 'root', 'ADMIN'), ('aa', 'CMP-2', 'root2', 'ADMIN');
                INSERT INTO aa.project VALUES ('root', 'aa', NULL), ('v1', 'aa', 'root.v1'), ('v2', 'aa', 'root.v2'),
                    ('other', 'aa', 'root2.other');
                INSERT INTO aa.project_address VALUES ('v1', 'v1'), ('v2', 'v2'), ('other', 'v1');
                """).update();
        task(admin, "w1", "v1", "2026-01-14T10:00", "2026-01-14T18:00"); // worked the day before, last sync then
        task(admin, "w1", "v1", "2026-01-15T10:00", "2026-01-16T20:00:30"); // arrives the next evening
        task(admin, "w2", "v2", "2026-01-15T09:00", "2026-01-15T09:05");
        task(admin, "w2", "v2", "2026-01-15T09:30", "2026-01-15T09:05"); // same minute: one sync
        task(admin, "w2", "v1", "2026-01-12T09:00", "2026-01-12T09:05"); // too early to read
        task(admin, "w3", "other", "2026-01-14T10:00", "2026-01-14T11:00"); // another campaign
        var properties = new FieldWatchProperties("made-up-salt-for-tests", ZONE, "aa", "CMP-1", LocalDate.of(2026, 1, 15),
                List.of("three", "four", "five"), List.of(), 0, 0,
                "postgresql://postgres:postgres@localhost:" + postgres.getPort() + "/postgres");
        hcm = new HcmDatabase(properties, new CampaignDay(properties));
        workers = new SyncSource(hcm).workers();
    }

    @AfterAll
    static void stop() throws IOException {
        hcm.close();
        postgres.close();
    }

    static Instant at(String local) {
        return LocalDateTime.parse(local).atZone(ZONE).toInstant();
    }

    static void task(JdbcClient admin, String worker, String project, String phoneTime, String serverTime) {
        admin.sql("INSERT INTO aa.project_task VALUES ('aa', ?, 'ADMINISTRATION_SUCCESS', ?, 'child', ?, ?)")
                .params(project, worker, at(phoneTime).toEpochMilli(), at(serverTime).toEpochMilli()).update();
    }

    @Test
    void readsHashedWorkersOfThisCampaignOnly() {
        assertThat(workers).hasSize(2);
        assertThat(workers.keySet()).allMatch(ref -> ref.matches("W-[0-9A-F]{10}"));
    }

    @Test
    void knowsWhoWorkedTheDayBeforeTheirLastSyncThenAndLaterSyncsByMinute() {
        SyncSource.Worker w1 = workers.values().stream().filter(SyncSource.Worker::workedDayBefore).findFirst().orElseThrow();
        assertThat(w1.areaPath()).isEqualTo("d1/b1/v1/");
        assertThat(w1.lastSyncBefore()).isEqualTo(at("2026-01-14T18:00"));
        assertThat(w1.syncs()).containsExactly(at("2026-01-16T20:00"));

        SyncSource.Worker w2 = workers.values().stream().filter(w -> !w.workedDayBefore()).findFirst().orElseThrow();
        assertThat(w2.lastSyncBefore()).isNull();
        assertThat(w2.syncs()).containsExactly(at("2026-01-15T09:05"));
    }
}
