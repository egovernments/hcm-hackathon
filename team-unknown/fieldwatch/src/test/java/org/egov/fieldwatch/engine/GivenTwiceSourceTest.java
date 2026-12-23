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
import org.egov.fieldwatch.engine.GivenTwiceSource.SecondDose;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;

/** Finds first doses given twice in a small made-up HCM database. The campaign day is 15 January, in round 3. */
class GivenTwiceSourceTest {
    private static final ZoneId ZONE = ZoneId.of("Asia/Kolkata");
    private static final String GIVEN = "ADMINISTRATION_SUCCESS", NOON = "2026-01-15T12:00", MORNING = "2026-01-15T08:00";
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
                CREATE TABLE aa.project (id text, tenantid text, projecthierarchy text, additionaldetails jsonb);
                CREATE TABLE aa.project_address (projectid text, boundary text);
                CREATE TABLE aa.project_task (id text, tenantid text, projectid text, status text, clientcreatedby text, projectbeneficiaryclientreferenceid text,
                    clientcreatedtime bigint, createdtime bigint, additionaldetails jsonb,
                    createdby text GENERATED ALWAYS AS (clientcreatedby) STORED);
                CREATE TABLE aa.task_resource (taskid text, productvariantid text, isdeleted boolean);
                CREATE TABLE aa.product_variant (id text, productid text);
                INSERT INTO aa.product_variant VALUES ('SPAQ1', 'SPAQ'), ('SPAQ2', 'SPAQ'), ('ORS', 'ZINC');
                INSERT INTO boundary_relationship VALUES ('aa', 'ADMIN', 'v1', 'c|s1|d1|b1');
                INSERT INTO aa.eg_cm_campaign_details VALUES ('aa', 'CMP-1', 'root', 'ADMIN'), ('aa', 'CMP-2', 'root2', 'ADMIN');
                INSERT INTO aa.project VALUES ('root', 'aa', NULL, '{"projectType": {"beneficiaryType": "INDIVIDUAL"}}'),
                    ('v1', 'aa', 'root.v1', '{}'), ('other', 'aa', 'root2.other', '{}');
                INSERT INTO aa.project_address VALUES ('v1', 'v1'), ('other', 'v1');
                """).update();
        var properties = new FieldWatchProperties("made-up-salt-for-tests", ZONE, "aa", "CMP-1", LocalDate.of(2026, 1, 15),
                List.of("three", "four", "five"), List.of(), 0, 0,
                "postgresql://postgres:postgres@localhost:" + postgres.getPort() + "/postgres");
        hcm = new HcmDatabase(properties, new CampaignDay(properties, TestSettings.TUNING), TestSettings.TUNING);
    }

    @AfterEach
    void empty() {
        admin.sql("TRUNCATE aa.project_task, aa.task_resource").update();
        admin.sql("UPDATE aa.project SET additionaldetails = '{\"projectType\": {\"beneficiaryType\": \"INDIVIDUAL\"}}' WHERE id = 'root'").update();
    }

    @AfterAll
    static void stop() throws IOException {
        hcm.close();
        postgres.close();
    }

    private static Instant at(String local) {
        return LocalDateTime.parse(local).atZone(ZONE).toInstant();
    }

    private static String key(String key, String value) {
        return "{\"key\": \"" + key + "\", \"value\": \"" + value + "\"}";
    }

    /** A first dose of round 3. It reaches the server two hours later. */
    private static void dose(String child, String worker, String phoneTime) {
        dose(child, worker, phoneTime, "v1", GIVEN, key("cycleIndex", "03"), key("doseIndex", "01"));
    }

    private static void dose(String child, String worker, String phoneTime, String project, String status, String... fields) {
        long at = at(phoneTime).toEpochMilli();
        String task = "t-" + ++records;
        admin.sql("INSERT INTO aa.project_task VALUES (?, 'aa', ?, ?, ?, ?, ?, ?, ?::jsonb)")
                .params(task, project, status, worker, child, at, at + 7_200_000, "{\"fields\": [" + String.join(",", fields) + "]}").update();
        admin.sql("INSERT INTO aa.task_resource VALUES (?, 'SPAQ1', false)").param(task).update();
    }

    /** The newest record gave this instead. */
    private static void instead(String medicine) {
        admin.sql("UPDATE aa.task_resource SET productvariantid = ? WHERE taskid = ?").params(medicine, "t-" + records).update();
    }

    private static List<SecondDose> read() {
        return new GivenTwiceSource(hcm, TestSettings.TUNING).doses(7);
    }

    @Test
    void theWorkerWhoCameSecondIsFound() {
        dose("a", "w1", MORNING);
        dose("a", "w2", NOON);
        assertThat(read()).singleElement().satisfies(d -> {
            assertThat(d.workerRef()).matches("W-[0-9A-F]{10}").isNotEqualTo(d.firstWorkerRef());
            assertThat(d.areaPath()).isEqualTo("d1/b1/v1/");
            assertThat(d.firstAt()).isEqualTo(at(MORNING));
            assertThat(d.givenAt()).isEqualTo(at(NOON));
            assertThat(d.arrivedAt()).isEqualTo(at("2026-01-15T14:00"));
            assertThat(d.wasOnServer()).isTrue();
        });
        dose("b", "w1", "2026-01-15T11:00"); // arrives at 13:00
        dose("b", "w1", NOON);
        assertThat(read()).hasSize(2).filteredOn(d -> !d.wasOnServer()).singleElement()
                .satisfies(d -> assertThat(d.workerRef()).isEqualTo(d.firstWorkerRef()));
    }

    @Test
    void theRoundDecides() {
        dose("last round", "w1", "2026-01-12T12:00", "v1", GIVEN, key("cycleIndex", "2"), key("doseIndex", "1"));
        dose("last round", "w2", NOON);
        dose("eight days ago", "w1", "2026-01-07T11:59");
        dose("eight days ago", "w2", NOON);
        assertThat(read()).isEmpty();
        dose("a week ago", "w1", "2026-01-08T12:00");
        dose("a week ago", "w2", NOON);
        dose("written another way", "w1", MORNING, "v1", GIVEN, key("cycleIndex", "3"));
        dose("written another way", "w2", NOON);
        dose("no round", "w1", MORNING, "v1", GIVEN);
        dose("no round", "w2", NOON, "v1", GIVEN);
        assertThat(read()).hasSize(3);
    }

    @Test
    void otherRecordsAreNormal() {
        dose("once", "w1", NOON);
        dose("take-home", "w1", NOON);
        dose("take-home", "w1", "2026-01-15T12:01", "v1", "DELIVERED", key("cycleIndex", "03"), key("doseIndex", "02"));
        dose("second dose", "w1", MORNING);
        dose("second dose", "w1", NOON, "v1", GIVEN, key("cycleIndex", "03"), key("doseIndex", "02"));
        dose("refused before", "w1", MORNING, "v1", "BENEFICIARY_REFUSED", key("cycleIndex", "03"));
        dose("refused before", "w1", NOON);
        dose("vomited", "w1", MORNING);
        dose("vomited", "w1", "2026-01-15T08:30", "v1", GIVEN, key("cycleIndex", "03"), key("reAdministered", "true"));
        dose("vomited too", "w1", MORNING);
        dose("vomited too", "w1", "2026-01-15T08:30", "v1", GIVEN, key("cycleIndex", "03"), key("taskType", "REDOSE"));
        dose("another campaign", "w1", MORNING);
        dose("another campaign", "w1", NOON, "other", GIVEN, key("cycleIndex", "03"));
        dose("yesterday", "w1", "2026-01-13T12:00");
        dose("yesterday", "w2", "2026-01-14T12:00");
        assertThat(read()).isEmpty();
    }

    @Test
    void theMedicineHasToBeTheSame() {
        dose("zinc right after", "w1", MORNING);
        dose("zinc right after", "w1", "2026-01-15T08:01");
        instead("ORS");
        dose("unknown to HCM", "w1", MORNING);
        dose("unknown to HCM", "w1", NOON);
        instead("NEW");
        assertThat(read()).isEmpty();
        dose("other strength", "w1", MORNING);
        dose("other strength", "w1", "2026-01-15T08:01");
        instead("ORS");
        dose("other strength", "w2", NOON);
        instead("SPAQ2");
        assertThat(read()).singleElement().satisfies(d -> assertThat(d.firstAt()).isEqualTo(at(MORNING)));
    }

    @Test
    void aChildCountsOnceForAWorker() {
        dose("a", "w1", MORNING);
        dose("a", "w2", NOON);
        dose("a", "w2", "2026-01-15T13:00");
        dose("a", "w3", "2026-01-15T15:00");
        assertThat(read()).hasSize(2).extracting(SecondDose::givenAt).containsExactlyInAnyOrder(at(NOON), at("2026-01-15T15:00"));
    }

    @Test
    void aCampaignForHouseholdsHasNoChildren() {
        dose("home", "w1", MORNING);
        dose("home", "w2", NOON);
        admin.sql("UPDATE aa.project SET additionaldetails = '{\"projectType\": {\"beneficiaryType\": \"HOUSEHOLD\"}}' WHERE id = 'root'").update();
        assertThat(read()).isEmpty();
    }
}
