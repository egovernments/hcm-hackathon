package org.egov.fieldwatch.engine;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.zaxxer.hikari.HikariDataSource;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.Arrays;
import java.util.HexFormat;
import java.util.List;
import org.egov.fieldwatch.TestSettings;
import org.egov.fieldwatch.checks.Delivery;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;

/** Reads a small made-up HCM database: one state, two campaigns, one campaign day. */
class DeliverySourceTest {
    private static final ZoneId ZONE = ZoneId.of("Asia/Kolkata");
    private static final String SALT = "made-up-salt-for-tests";
    private static EmbeddedPostgres postgres;
    private static JdbcClient admin;
    private static HcmDatabase hcm;

    @BeforeAll
    static void start() throws IOException {
        postgres = EmbeddedPostgres.start();
        admin = JdbcClient.create(postgres.getPostgresDatabase());
        admin.sql("""
                CREATE TABLE boundary_relationship (tenantid text, hierarchytype text, code text, ancestralmaterializedpath text);
                CREATE SCHEMA aa;
                -- some states have an empty copy of their own, the areas are in public
                CREATE TABLE aa.boundary_relationship (tenantid text, hierarchytype text, code text, ancestralmaterializedpath text);
                CREATE TABLE aa.eg_cm_campaign_details (tenantid text, campaignnumber text, projectid text, hierarchytype text);
                CREATE TABLE aa.project (id text, tenantid text, projecthierarchy text);
                CREATE TABLE aa.project_address (projectid text, boundary text);
                CREATE TABLE aa.project_task (tenantid text, projectid text, status text, clientcreatedby text,
                    projectbeneficiaryclientreferenceid text, clientcreatedtime bigint, createdtime bigint,
                    createdby text GENERATED ALWAYS AS (clientcreatedby) STORED);
                INSERT INTO boundary_relationship VALUES ('aa', 'ADMIN', 'v1', 'c|s1|d1|b/1'), ('aa', 'ADMIN', 'b/1', 'c|s1|d1'),
                    ('aa', 'OTHER', 'v1', 'x|y|z');
                INSERT INTO aa.eg_cm_campaign_details VALUES ('aa', 'CMP-1', 'root', 'ADMIN'), ('aa', 'CMP-2', 'root2', 'ADMIN');
                INSERT INTO aa.project VALUES ('root', 'aa', NULL), ('block', 'aa', 'root.block'), ('village', 'aa', 'root.block.village'),
                    ('elsewhere', 'aa', 'root2.elsewhere');
                INSERT INTO aa.project_address VALUES ('block', 'b/1'), ('village', 'v1'), ('elsewhere', 'v1');
                """).update();
        var properties = new FieldWatchProperties(SALT, ZONE, "aa", "CMP-1", LocalDate.of(2026, 1, 15),
                List.of("three", "four", "five"), List.of(), 0, 0,
                "postgresql://postgres:postgres@localhost:" + postgres.getPort() + "/postgres");
        hcm = new HcmDatabase(properties, new CampaignDay(properties, TestSettings.TUNING), TestSettings.TUNING);
        hcm.rest = Duration.ZERO;
    }

    @AfterAll
    static void stop() throws IOException {
        hcm.close();
        postgres.close();
    }

    @BeforeEach
    void noTasks() {
        admin.sql("TRUNCATE aa.project_task").update();
    }

    static Instant at(String local) {
        return LocalDateTime.parse(local).atZone(ZONE).toInstant();
    }

    static void task(String worker, String child, String project, String status, String phoneTime, String serverTime) {
        admin.sql("INSERT INTO aa.project_task VALUES ('aa', ?, ?, ?, ?, ?, ?)")
                .params(Arrays.asList(project, status, worker, child, at(phoneTime).toEpochMilli(), at(serverTime).toEpochMilli())).update();
    }

    static void given(String worker, String child, String phoneTime, String serverTime) {
        task(worker, child, "village", "ADMINISTRATION_SUCCESS", phoneTime, serverTime);
    }

    static List<Delivery> load() {
        return new DeliverySource(hcm).loadDay();
    }

    @Test
    void readsHashedWorkerAreaAndBothTimes() throws GeneralSecurityException {
        given("worker-1", "child-1", "2026-01-15T09:30", "2026-01-15T18:00");
        byte[] hash = MessageDigest.getInstance("SHA-256").digest(("worker-1" + SALT).getBytes(StandardCharsets.UTF_8));
        String ref = "W-" + HexFormat.of().withUpperCase().formatHex(hash).substring(0, 10);
        assertThat(load()).containsExactly(
                new Delivery(ref, "d1/b-1/v1/", at("2026-01-15T09:30"), at("2026-01-15T18:00")));
    }

    @Test
    void theDayRunsFromMidnightToMidnightInTheCampaignsTimeZone() {
        given("w", "too-early", "2026-01-14T23:59:59", "2026-01-15T08:00");
        given("w", "first", "2026-01-15T00:00", "2026-01-15T08:00");
        given("w", "last", "2026-01-15T23:59:59", "2026-01-16T08:00");
        given("w", "too-late", "2026-01-16T00:00", "2026-01-16T08:00");
        assertThat(load()).extracting(Delivery::occurredAt)
                .containsExactlyInAnyOrder(at("2026-01-15T00:00"), at("2026-01-15T23:59:59"));
    }

    @Test
    void readsAnotherDayOfTheCampaign() {
        given("w", "the day itself", "2026-01-15T10:00", "2026-01-15T11:00");
        given("w", "three days before", "2026-01-12T10:00", "2026-01-13T23:00");
        given("w", "came too late", "2026-01-12T10:00", "2026-01-14T00:01");
        DeliverySource source = new DeliverySource(hcm);
        assertThat(source.loadDay(LocalDate.of(2026, 1, 12))).extracting(Delivery::occurredAt).containsExactly(at("2026-01-12T10:00"));
        assertThat(source.loadDay(LocalDate.of(2026, 1, 15))).isEqualTo(source.loadDay()).hasSize(1);
    }

    @Test
    void countsAChildOncePerWorkerAtTheFirstPhoneTime() {
        given("w1", "child", "2026-01-15T11:00", "2026-01-15T12:00");
        given("w1", "child", "2026-01-15T10:00", "2026-01-15T13:00");
        given("w2", "child", "2026-01-15T14:00", "2026-01-15T15:00");
        assertThat(load()).extracting(Delivery::occurredAt)
                .containsExactlyInAnyOrder(at("2026-01-15T10:00"), at("2026-01-15T14:00"));
    }

    @Test
    void leavesOutWhatIsNotADeliveryOfThisCampaign() {
        task("w", "refused", "village", "BENEFICIARY_REFUSED", "2026-01-15T10:00", "2026-01-15T11:00");
        task("w", "other-campaign", "elsewhere", "ADMINISTRATION_SUCCESS", "2026-01-15T10:00", "2026-01-15T11:00");
        task("", "no-worker", "village", "ADMINISTRATION_SUCCESS", "2026-01-15T10:00", "2026-01-15T11:00");
        task("w", "no-project", null, "ADMINISTRATION_SUCCESS", "2026-01-15T10:00", "2026-01-15T11:00");
        given("w", "arrived-before-it-happened", "2026-01-15T10:00", "2026-01-15T09:00");
        given("w", "after-the-replay", "2026-01-15T10:00", "2026-01-17T00:01");
        assertThat(load()).isEmpty();
        given("w", "end-of-the-replay", "2026-01-15T10:00", "2026-01-17T00:00");
        assertThat(load()).hasSize(1);
    }

    @Test
    void aMissingAreaLevelIsAnEmptyPart() {
        task("w", "child", "block", "ADMINISTRATION_SUCCESS", "2026-01-15T10:00", "2026-01-15T11:00");
        assertThat(load()).extracting(Delivery::areaPath).containsExactly("d1/b-1//");
    }

    @Test
    void aWrongCampaignNumberIsAnErrorNotAnEmptyDay() {
        var properties = new FieldWatchProperties(SALT, ZONE, "aa", "NO-SUCH", LocalDate.of(2026, 1, 15), List.of("three"), List.of(),
                0, 0, "postgresql://postgres:postgres@localhost:" + postgres.getPort() + "/postgres");
        HcmDatabase other = new HcmDatabase(properties, new CampaignDay(properties, TestSettings.TUNING), TestSettings.TUNING);
        assertThatThrownBy(other::areas).hasMessageContaining("FIELDWATCH_CAMPAIGN").hasMessageNotContaining("NO-SUCH");
        other.close();
    }

    /** Most states share the area table, some have a filled one of their own. */
    @Test
    void theStatesOwnAreaTableComesFirst() {
        admin.sql("INSERT INTO aa.boundary_relationship VALUES ('aa', 'ADMIN', 'v1', 'c|s1|own|b9'), ('aa', 'ADMIN', 'b/1', 'c|s1|own')").update();
        HcmDatabase own = with("aa", "CMP-1", List.of("three", "four", "five"), url());
        try {
            assertThat(own.areas()).containsEntry("village", "own/b9/v1/").containsEntry("block", "own/b-1//");
            assertThat(own.areas()).isSameAs(own.areas()); // read once
        } finally {
            admin.sql("TRUNCATE aa.boundary_relationship").update();
            own.close();
        }
    }

    @Test
    void aPathIsWholeWhenNoPartIsEmpty() {
        assertThat(HcmDatabase.isWholePath("d1/b1/v1/")).isTrue();
        assertThat(HcmDatabase.isWholePath("d1/b1//")).isFalse();
        assertThat(HcmDatabase.isWholePath("d1//v1/")).isFalse();
        assertThat(HcmDatabase.isWholePath("/b1/v1/")).isFalse();
    }

    @Test
    void aSaltOfSixteenCharactersIsLongEnough() {
        var properties = new FieldWatchProperties("sixteen-letters!", ZONE, "aa", "CMP-1", LocalDate.of(2026, 1, 15), List.of("three"),
                List.of(), 0, 0, url());
        HcmDatabase shortest = new HcmDatabase(properties, new CampaignDay(properties, TestSettings.TUNING), TestSettings.TUNING);
        assertThat(shortest.areas()).containsKey("village");
        shortest.close();
    }

    @Test
    void aShortSaltIsRefused() {
        var properties = new FieldWatchProperties("fifteen-letters", ZONE, "aa", "CMP-1", LocalDate.of(2026, 1, 15), List.of("three"),
                List.of(), 0, 0, "postgresql://postgres:postgres@localhost:" + postgres.getPort() + "/postgres");
        assertThatThrownBy(new HcmDatabase(properties, new CampaignDay(properties, TestSettings.TUNING), TestSettings.TUNING)::areas).hasMessageContaining("FIELDWATCH_SALT");
    }

    private static String url() {
        return "postgresql://postgres:postgres@localhost:" + postgres.getPort() + "/postgres";
    }

    private static HcmDatabase with(String tenant, String campaign, List<String> levels, String url) {
        var properties = new FieldWatchProperties(SALT, ZONE, tenant, campaign, LocalDate.of(2026, 1, 15), levels, List.of(), 0, 0, url);
        return new HcmDatabase(properties, new CampaignDay(properties, TestSettings.TUNING), TestSettings.TUNING);
    }

    @Test
    void wrongSettingsAreRefusedByNameBeforeAnyQuery() {
        String url = url();
        for (String tenant : List.of("aa\", public; DROP TABLE project_task; --", "AA", "1a", "aa-b")) {
            HcmDatabase other = with(tenant, "CMP-1", List.of("three"), url);
            assertThatThrownBy(other::areas).as(tenant).hasMessageContaining("FIELDWATCH_TENANT");
            other.close();
        }
        HcmDatabase level = with("aa", "CMP-1", List.of("three", "eleventh"), url);
        assertThatThrownBy(level::areas).hasMessageContaining("area-levels");
        level.close();
        for (String missing : List.of("url", "tenant", "campaign")) {
            HcmDatabase other = with(missing.equals("tenant") ? "" : "aa", missing.equals("campaign") ? " " : "CMP-1", List.of("three"),
                    missing.equals("url") ? "" : url);
            assertThatThrownBy(other::areas).as(missing).hasMessageContaining("DATABASE_URL, FIELDWATCH_TENANT, FIELDWATCH_CAMPAIGN");
        }
    }

    @Test
    void cannotChangeHcmData() {
        given("w", "child", "2026-01-15T10:00", "2026-01-15T11:00");
        assertThatThrownBy(() -> hcm.query("DELETE FROM project_task RETURNING status", (rs, n) -> rs.getString(1)))
                .rootCause().hasMessageContaining("read-only transaction");
        assertThat(load()).hasSize(1);
    }

    @Test
    void readsTheAddressTheSandboxGives() {
        try (HikariDataSource pool = HcmDatabase.open("postgresql://te%40m:p%40ss%2Fw%3Aord+1@db.example:6432/hcm?sslmode=require", TestSettings.TUNING.hcm())) {
            assertThat(pool.getJdbcUrl()).isEqualTo("jdbc:postgresql://db.example:6432/hcm?sslmode=require");
            assertThat(pool.getUsername()).isEqualTo("te@m");
            assertThat(pool.getPassword()).isEqualTo("p@ss/w:ord+1");
        }
        try (HikariDataSource pool = HcmDatabase.open("postgres://team:100%@home@db.example/hcm", TestSettings.TUNING.hcm())) {
            assertThat(pool.getJdbcUrl()).isEqualTo("jdbc:postgresql://db.example/hcm");
            assertThat(pool.getPassword()).isEqualTo("100%@home");
        }
    }

    /** All teams share the database, so the engine takes few connections and can only read. */
    @Test
    void takesTwoConnectionsAtMostAndOnlyReads() {
        try (HikariDataSource pool = HcmDatabase.open("postgres://team:x@db.example/hcm", TestSettings.TUNING.hcm())) {
            assertThat(pool.isReadOnly()).isTrue();
            assertThat(pool.isAutoCommit()).isFalse();
            assertThat(pool.getMaximumPoolSize()).isEqualTo(2);
            assertThat(pool.getMinimumIdle()).isZero();
            assertThat(pool.getDataSourceProperties()).containsEntry("socketTimeout", "90").containsEntry("prepareThreshold", "0");
        }
    }

    @Test
    void aWrongAddressIsRefusedWithoutShowingThePassword() {
        assertThatThrownBy(() -> HcmDatabase.open("mysql://team:hunter2@db.example/hcm", TestSettings.TUNING.hcm()))
                .hasMessageStartingWith("DATABASE_URL must look like").hasMessageNotContaining("hunter2");
    }
}
