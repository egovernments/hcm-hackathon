package org.egov.fieldwatch.engine;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import java.util.stream.IntStream;
import org.egov.fieldwatch.TestSettings;
import org.egov.fieldwatch.checks.AreaCoverage;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.simple.JdbcClient;

/** A small copy of HCM's tables with made-up rows. The campaign day is 15 January. */
class CoverageSourceTest {
    private static final ZoneId ZONE = ZoneId.of("Asia/Kolkata");
    private static final String GIVEN = "ADMINISTRATION_SUCCESS";
    private static EmbeddedPostgres postgres;
    private static JdbcClient admin;
    private static FieldWatchProperties properties;
    private static HcmDatabase hcm;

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
                CREATE TABLE aa.project_target (projectid text, beneficiarytype text, targetno bigint, isdeleted boolean);
                CREATE TABLE aa.project_task (tenantid text, projectid text, status text, projectbeneficiaryclientreferenceid text,
                    clientcreatedtime bigint, createdtime bigint, createdby text DEFAULT 'u1');
                INSERT INTO boundary_relationship VALUES ('aa', 'ADMIN', 'b1', 'c|s1|d1'), ('aa', 'ADMIN', 'f1', 'c|s1|d1|b1'),
                    ('aa', 'ADMIN', 'v1', 'c|s1|d1|b1|f1'), ('aa', 'ADMIN', 'v2', 'c|s1|d1|b1|f1'), ('aa', 'ADMIN', 'f2', 'c|s1|d1|b1');
                INSERT INTO aa.eg_cm_campaign_details VALUES ('aa', 'CMP-1', 'root', 'ADMIN');
                INSERT INTO aa.project VALUES ('block', 'aa', 'root.block'), ('facility', 'aa', 'root.block.facility'),
                    ('village1', 'aa', 'root.block.facility.village1'), ('village2', 'aa', 'root.block.facility.village2'),
                    ('empty', 'aa', 'root.block.empty'), ('elsewhere', 'aa', 'root2.elsewhere');
                INSERT INTO aa.project_address VALUES ('block', 'b1'), ('facility', 'f1'), ('village1', 'v1'), ('village2', 'v2'),
                    ('empty', 'f2'), ('elsewhere', 'f1');
                INSERT INTO aa.project_target VALUES ('block', 'INDIVIDUAL', 150, false), ('facility', 'INDIVIDUAL', 100, false),
                    ('facility', 'PRODUCT', 500, false), ('village1', 'INDIVIDUAL', 100, false), ('village2', 'INDIVIDUAL', 0, false),
                    ('empty', 'INDIVIDUAL', 50, NULL), ('empty', 'INDIVIDUAL', 900, true), ('elsewhere', 'INDIVIDUAL', 700, false);
                """).update();
        properties = new FieldWatchProperties("test-salt-0123456789", ZONE, "aa", "CMP-1", LocalDate.of(2026, 1, 15),
                List.of("three", "four", "five"), List.of(), 0, 0,
                "postgresql://postgres:postgres@localhost:" + postgres.getPort() + "/postgres");
        hcm = new HcmDatabase(properties, new CampaignDay(properties, TestSettings.TUNING), TestSettings.TUNING);
    }

    @AfterAll
    static void stop() throws IOException {
        hcm.close();
        postgres.close();
    }

    @BeforeEach
    void empty() {
        admin.sql("TRUNCATE aa.project_task").update();
    }

    private static long at(String time) {
        return LocalDateTime.parse(time).atZone(ZONE).toInstant().toEpochMilli();
    }

    private static void visit(String project, String child, String status, String phone, String server) {
        admin.sql("INSERT INTO aa.project_task VALUES ('aa', ?, ?, ?, ?, ?)").params(project, status, child, at(phone), at(server)).update();
    }

    private static Map<String, AreaCoverage> areas() {
        return new CoverageSource(hcm, TestSettings.TUNING).areas().stream().collect(Collectors.toMap(AreaCoverage::areaPath, a -> a));
    }

    @Test
    void countsEachChildOnceSinceTheRoundBegan() {
        visit("village1", "old", GIVEN, "2026-01-01T10:00:00", "2026-01-01T11:00:00"); // the round before
        visit("village1", "a", GIVEN, "2026-01-14T10:00:00", "2026-01-14T11:00:00");
        visit("village1", "a", GIVEN, "2026-01-15T10:00:00", "2026-01-15T11:00:00");
        visit("village2", "b", "BENEFICIARY_ABSENT", "2026-01-15T10:00:00", "2026-01-15T11:00:00");
        visit("facility", "c", GIVEN, "2026-01-15T10:00:00", "2026-01-15T11:00:00");
        assertThat(areas()).containsOnly(Map.entry("d1/b1/f1/", new AreaCoverage("d1/b1/f1/", false, 2, 100, 3)),
                Map.entry("d1/b1/f2/", new AreaCoverage("d1/b1/f2/", false, 2, 50, 0)));
    }

    /** A bednet visit is saved once per household, so against the target for people nearly every area would look missed. */
    @Test
    void aBednetCampaignIsComparedWithTheTargetForHouseholds() {
        admin.sql("INSERT INTO aa.project VALUES ('root', 'aa', NULL, '{\"projectType\": {\"beneficiaryType\": \"HOUSEHOLD\"}}')").update();
        admin.sql("INSERT INTO aa.project_target VALUES ('facility', 'HOUSEHOLD', 20, false)").update();
        try {
            visit("village1", "house", GIVEN, "2026-01-15T10:00:00", "2026-01-15T11:00:00");
            assertThat(areas()).containsOnly(Map.entry("d1/b1/f1/", new AreaCoverage("d1/b1/f1/", true, 1, 20, 1)));
        } finally {
            admin.sql("DELETE FROM aa.project WHERE id = 'root'").update();
            admin.sql("DELETE FROM aa.project_target WHERE beneficiarytype = 'HOUSEHOLD'").update();
        }
    }

    @Test
    void aMalariaCampaignIsComparedWithTheTargetForPeople() {
        admin.sql("INSERT INTO aa.project VALUES ('root', 'aa', NULL, '{\"projectType\": {\"beneficiaryType\": \"INDIVIDUAL\"}}')").update();
        try {
            visit("village1", "a", GIVEN, "2026-01-15T10:00:00", "2026-01-15T11:00:00");
            assertThat(areas().get("d1/b1/f1/")).isEqualTo(new AreaCoverage("d1/b1/f1/", false, 1, 100, 1));
        } finally {
            admin.sql("DELETE FROM aa.project WHERE id = 'root'").update();
        }
    }

    @Test
    void leavesOutWhatIsNotAVisitOnOrBeforeTheDay() {
        visit("village1", "a", GIVEN, "2026-01-15T23:59:59", "2026-01-16T11:59:59"); // synced just in time
        visit("village1", "late", GIVEN, "2026-01-15T10:00:00", "2026-01-16T12:00:00");
        visit("village1", "tomorrow", GIVEN, "2026-01-16T00:00:00", "2026-01-16T01:00:00");
        visit("village1", "tablets", "DELIVERED", "2026-01-15T10:00:00", "2026-01-15T11:00:00");
        visit("elsewhere", "other", GIVEN, "2026-01-15T10:00:00", "2026-01-15T11:00:00");
        assertThat(areas().get("d1/b1/f1/")).isEqualTo(new AreaCoverage("d1/b1/f1/", false, 1, 100, 1));
    }

    @Test
    void aRoundBeginsAfterThreeQuietDays() {
        assertThat(CoverageSource.roundBegan(Map.of(0, 1000L), TestSettings.TUNING.coverage())).isZero();
        assertThat(CoverageSource.roundBegan(Map.of(0, 1000L, -1, 900L, -2, 20L, -3, 5L), TestSettings.TUNING.coverage())).isEqualTo(1); // a few test records
        assertThat(CoverageSource.roundBegan(Map.of(0, 1000L, -1, 900L, -4, 800L), TestSettings.TUNING.coverage())).isEqualTo(4); // a weekend in between
        assertThat(CoverageSource.roundBegan(Map.of(0, 1000L, -1, 900L, -5, 800L), TestSettings.TUNING.coverage())).isEqualTo(1);
        assertThat(CoverageSource.roundBegan(Map.of(0, 3L, -4, 1000L, -5, 900L), TestSettings.TUNING.coverage())).isEqualTo(5); // only stragglers on the day itself
    }

    /** Only 20 days are read, so a round is never said to be longer. A tenth of the busiest day is just enough for a working day. */
    @Test
    void theEdgesOfARound() {
        Map<Integer, Long> everyDay = IntStream.rangeClosed(0, 25).boxed().collect(Collectors.toMap(d -> -d, d -> 1000L));
        assertThat(CoverageSource.roundBegan(everyDay, TestSettings.TUNING.coverage())).isEqualTo(20);
        assertThat(CoverageSource.roundBegan(Map.of(-20, 1000L), TestSettings.TUNING.coverage())).isEqualTo(20);
        assertThat(CoverageSource.roundBegan(Map.of(), TestSettings.TUNING.coverage())).isEqualTo(20); // no records at all
        assertThat(CoverageSource.roundBegan(Map.of(0, 1000L, -1, 100L), TestSettings.TUNING.coverage())).isEqualTo(1);
        assertThat(CoverageSource.roundBegan(Map.of(0, 1000L, -1, 99L), TestSettings.TUNING.coverage())).isZero();
    }

    @Test
    void readsTheSharedDatabaseOnlyOnce() {
        visit("village1", "a", GIVEN, "2026-01-15T10:00:00", "2026-01-15T11:00:00");
        CoverageSource source = new CoverageSource(hcm, TestSettings.TUNING);
        List<AreaCoverage> first = source.areas();
        visit("village1", "b", GIVEN, "2026-01-15T10:00:00", "2026-01-15T11:00:00");
        assertThat(source.areas()).isSameAs(first);
        assertThat(areas().get("d1/b1/f1/").visited()).isEqualTo(2); // a new run sees both
    }

    @Test
    void aFailedReadGivesTheSharedDatabaseARest() {
        HcmDatabase own = new HcmDatabase(properties, new CampaignDay(properties, TestSettings.TUNING), TestSettings.TUNING);
        try {
            assertThat(own.query("SELECT 1", (rs, n) -> n)).hasSize(1);
            assertThatThrownBy(() -> own.query("SELECT nothing", (rs, n) -> n)).isInstanceOf(DataAccessException.class);
            assertThatThrownBy(() -> own.query("SELECT 1", (rs, n) -> n)).hasMessageContaining("waiting");
        } finally {
            own.close();
        }
    }
}
