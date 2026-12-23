package org.egov.fieldwatch.engine;

import static org.assertj.core.api.Assertions.assertThat;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import org.egov.fieldwatch.TestSettings;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;

/** Finds records saved "after" they arrived in a small made-up HCM database. The campaign day is 15 January. */
class ClockSourceTest {
    private static final ZoneId ZONE = ZoneId.of("Asia/Kolkata");
    private static EmbeddedPostgres postgres;
    private static HcmDatabase hcm;
    private static List<ClockSource.Ahead> records;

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
        task(admin, "w1", "v1", "2026-01-15T12:00", "2026-01-15T10:00"); // two hours ahead
        task(admin, "w1", "v2", "2026-01-15T10:00:01", "2026-01-15T10:00"); // one second ahead: the check decides
        task(admin, "w2", "v1", "2026-01-15T10:00", "2026-01-15T10:00"); // sent at once
        task(admin, "w2", "v1", "2026-01-15T09:00", "2026-01-15T10:00"); // normal
        task(admin, "w3", "v1", "2026-01-14T23:59:59", "2026-01-14T20:00"); // arrived the day before
        task(admin, "w3", "v1", "2026-01-17T10:00", "2026-01-16T00:00"); // arrived the day after
        task(admin, "w4", "other", "2026-01-15T12:00", "2026-01-15T10:00"); // another campaign
        var properties = new FieldWatchProperties("made-up-salt-for-tests", ZONE, "aa", "CMP-1", LocalDate.of(2026, 1, 15),
                List.of("three", "four", "five"), List.of(), 0, 0,
                "postgresql://postgres:postgres@localhost:" + postgres.getPort() + "/postgres");
        hcm = new HcmDatabase(properties, new CampaignDay(properties, TestSettings.TUNING), TestSettings.TUNING);
        records = new ClockSource(hcm).records();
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
    void findsRecordsFromAPhoneWhoseClockIsAhead() {
        assertThat(records).hasSize(2).allSatisfy(r -> {
            assertThat(r.workerRef()).matches("W-[0-9A-F]{10}");
            assertThat(r.arrivedAt()).isEqualTo(at("2026-01-15T10:00"));
        });
        assertThat(records).extracting(ClockSource.Ahead::savedAt).containsExactlyInAnyOrder(at("2026-01-15T12:00"), at("2026-01-15T10:00:01"));
        assertThat(records).extracting(ClockSource.Ahead::areaPath).containsExactlyInAnyOrder("d1/b1/v1/", "d1/b1/v2/");
    }
}
