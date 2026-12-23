package org.egov.fieldwatch.checks.signals;

import static org.assertj.core.api.Assertions.assertThat;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import org.egov.fieldwatch.TestSignals;
import org.egov.fieldwatch.checks.Reading;
import org.egov.fieldwatch.engine.HcmDatabase;
import org.egov.fieldwatch.engine.TestHcm;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;

/** Counts homes per place in a small made-up HCM database. The campaign day is 15 January. */
class WorkerSpotsFromHcmTest {
    private static final ZoneId ZONE = ZoneId.of("Asia/Kolkata");
    private static final double LAT = 10.12341, LON = 7.65432;
    private static EmbeddedPostgres postgres;
    private static JdbcClient admin;
    private static HcmDatabase hcm;
    private static int records;

    @BeforeAll
    static void start() throws IOException {
        postgres = EmbeddedPostgres.start();
        admin = JdbcClient.create(postgres.getPostgresDatabase());
        admin.sql("""
                CREATE TABLE boundary_relationship (tenantid text, hierarchytype text, code text, ancestralmaterializedpath text);
                CREATE SCHEMA aa;
                CREATE TABLE aa.eg_cm_campaign_details (tenantid text, campaignnumber text, projectid text, hierarchytype text);
                CREATE TABLE aa.project (id text, tenantid text, projecthierarchy text);
                CREATE TABLE aa.project_address (projectid text, boundary text);
                CREATE TABLE aa.project_task (tenantid text, projectid text, status text, clientcreatedby text, addressid text,
                    projectbeneficiaryclientreferenceid text, clientcreatedtime bigint, createdtime bigint,
                    createdby text GENERATED ALWAYS AS (clientcreatedby) STORED);
                CREATE TABLE aa.address (id text, latitude double precision, longitude double precision);
                CREATE TABLE aa.project_beneficiary (clientreferenceid text, beneficiaryclientreferenceid text);
                CREATE TABLE aa.household_member (householdclientreferenceid text, individualclientreferenceid text, isdeleted boolean);
                CREATE TABLE aa.household (clientreferenceid text, addressid text, clientcreatedby text, clientcreatedtime bigint);
                INSERT INTO boundary_relationship VALUES ('aa', 'ADMIN', 'v1', 'c|s1|d1|b1'), ('aa', 'ADMIN', 'v2', 'c|s1|d1|b1');
                INSERT INTO aa.eg_cm_campaign_details VALUES ('aa', 'CMP-1', 'root', 'ADMIN'), ('aa', 'CMP-2', 'root2', 'ADMIN');
                INSERT INTO aa.project VALUES ('root', 'aa', NULL), ('v1', 'aa', 'root.v1'), ('v2', 'aa', 'root.v2'), ('other', 'aa', 'root2.other');
                INSERT INTO aa.project_address VALUES ('v1', 'v1'), ('v2', 'v2'), ('other', 'v1');
                """).update();
        hcm = TestHcm.over(postgres);
    }

    @AfterEach
    void empty() {
        admin.sql("TRUNCATE aa.project_task, aa.address, aa.project_beneficiary, aa.household_member, aa.household").update();
    }

    @AfterAll
    static void stop() throws IOException {
        TestHcm.close(hcm);
        postgres.close();
    }

    private static Instant at(String local) {
        return LocalDateTime.parse(local).atZone(ZONE).toInstant();
    }

    /** One child of this home, recorded at this place. A home of null means HCM has no household for the child. */
    private static void child(String home, double lat, double lon, String phoneTime) {
        child(home, lat, lon, phoneTime, "v1", "ADMINISTRATION_SUCCESS", 60_000);
    }

    private static void child(String home, double lat, double lon, String phoneTime, String project, String status, long later) {
        String id = "x" + ++records;
        admin.sql("INSERT INTO aa.address VALUES (?, ?, ?)").params(id, lat, lon).update();
        admin.sql("INSERT INTO aa.project_beneficiary VALUES (?, ?)").params("b" + id, id).update();
        if (home != null) admin.sql("INSERT INTO aa.household_member VALUES (?, ?, false)").params(home, id).update();
        long time = at(phoneTime).toEpochMilli();
        admin.sql("INSERT INTO aa.project_task VALUES ('aa', ?, ?, 'w1', ?, ?, ?, ?)")
                .params(project, status, id, "b" + id, time, time + later).update();
    }

    private static void registered(String home, double lat, double lon, String worker, String phoneTime) {
        String id = "r" + ++records;
        admin.sql("INSERT INTO aa.address VALUES (?, ?, ?)").params(id, lat, lon).update();
        admin.sql("INSERT INTO aa.household VALUES (?, ?, ?, ?)").params(home, id, worker, at(phoneTime).toEpochMilli()).update();
    }

    private static List<Reading> read() {
        return TestSignals.readings(TestSignals.on(hcm, "worker_spots"), Map.of());
    }

    private static int number(Reading reading, String evidence) {
        return ((Number) reading.evidence().get(evidence)).intValue();
    }

    private static double metric(Reading reading, String name) {
        return reading.metrics().get(name).value().doubleValue();
    }

    @Test
    void countsHomesAtTheBusiestPlace() {
        child("h1", LAT, LON, "2026-01-15T09:00");
        child("h1", LAT, LON, "2026-01-15T09:01"); // the same home again
        child("h2", LAT + 0.00003, LON, "2026-01-15T09:20"); // three metres away
        child(null, LAT, LON, "2026-01-15T09:10"); // no household: a home of its own
        child("h3", LAT + 0.001, LON, "2026-01-15T10:00"); // 110 metres away
        assertThat(read()).singleElement().satisfies(s -> {
            assertThat(s.workerRef()).matches("W-[0-9A-F]{10}");
            assertThat(s.areaPath()).isEqualTo("d1/b1/v1/");
            assertThat(number(s, "homes_that_day")).isEqualTo(4);
            assertThat(number(s, "homes_at_the_spot")).isEqualTo(3);
            assertThat(number(s, "deliveries_at_the_spot")).isEqualTo(4);
            assertThat(metric(s, "records_per_position")).isEqualTo(2); // 4 records at 2 positions
            assertThat(metric(s, "seconds_per_home")).isEqualTo(600); // 9:00, 9:10 and 9:20
            assertThat(s.evidence()).containsEntry("first_at", at("2026-01-15T09:00").toString());
            assertThat(s.at()).isEqualTo(at("2026-01-15T09:20"));
        });
    }

    @Test
    void aRecordWithoutAPositionCountsAsAHomeButNotAsAPlace() {
        child("h1", LAT, LON, "2026-01-15T09:00");
        child("h2", 0, 0, "2026-01-15T09:05");
        child("h3", 0, 0, "2026-01-15T09:06");
        assertThat(read()).singleElement().satisfies(s -> {
            assertThat(number(s, "homes_that_day")).isEqualTo(3);
            assertThat(number(s, "homes_at_the_spot")).isEqualTo(1);
        });
    }

    @Test
    void tellsWhoRegisteredTheHomesAtThisPlaceBefore() {
        for (int i = 1; i <= 5; i++) child("h" + i, LAT, LON, "2026-01-15T09:0" + i);
        registered("h1", LAT + 0.0001, LON, "w1", "2026-01-14T09:00"); // 11 metres away
        registered("h2", LAT, LON - 0.0001, "w2", "2026-01-14T09:00");
        registered("h3", LAT, LON + 0.0001, "w2", "2026-01-14T09:00");
        registered("h4", LAT + 0.0003, LON, "w2", "2026-01-14T09:00"); // 33 metres away
        registered("h5", LAT + 0.0001, LON, "w2", "2026-01-15T00:00"); // registered today
        assertThat(read()).singleElement().satisfies(s -> {
            assertThat(number(s, "homes_at_the_spot")).isEqualTo(5);
            assertThat(number(s, "homes_same_worker_registered_there")).isEqualTo(1);
            assertThat(metric(s, "neighbours_share_pct")).isEqualTo(40); // 2 of 5
        });
    }

    @Test
    void aPositionCopiedFromTheSavedHomeIsNotAPlace() {
        for (int i = 1; i <= 3; i++) child("h" + i, LAT, LON, "2026-01-15T09:0" + i);
        registered("h1", LAT, LON, "w1", "2026-01-14T09:00");
        registered("h2", LAT, LON, "w1", "2026-01-15T00:00"); // registered today, so the worker was there today
        assertThat(read()).singleElement().satisfies(s -> {
            assertThat(number(s, "homes_that_day")).isEqualTo(3);
            assertThat(number(s, "homes_at_the_spot")).isEqualTo(2);
        });
    }

    @Test
    void leavesOutOtherCampaignsDaysResultsAndLateRecords() {
        child("h1", LAT, LON, "2026-01-15T09:00", "other", "ADMINISTRATION_SUCCESS", 60_000);
        child("h2", LAT, LON, "2026-01-15T09:00", "v1", "BENEFICIARY_ABSENT", 60_000);
        child("h3", LAT, LON, "2026-01-14T23:59", "v1", "ADMINISTRATION_SUCCESS", 60_000);
        child("h4", LAT, LON, "2026-01-15T23:59:30", "v1", "ADMINISTRATION_SUCCESS", 60_000); // reached the server after midnight
        assertThat(read()).isEmpty();
    }

    @Test
    void aWorkerInTwoAreasCountsOnceWithTheBusiestPlace() {
        child("h1", LAT, LON, "2026-01-15T09:00", "v1", "ADMINISTRATION_SUCCESS", 60_000);
        child("h2", LAT, LON, "2026-01-15T09:10", "v2", "ADMINISTRATION_SUCCESS", 60_000);
        child("h3", LAT, LON, "2026-01-15T09:20", "v2", "ADMINISTRATION_SUCCESS", 60_000);
        assertThat(read()).singleElement().satisfies(s -> {
            assertThat(s.areaPath()).isEqualTo("d1/b1/v2/");
            assertThat(number(s, "homes_at_the_spot")).isEqualTo(2);
            assertThat(number(s, "homes_that_day")).isEqualTo(3);
        });
    }
}
