package org.egov.fieldwatch.engine;

import static org.assertj.core.api.Assertions.assertThat;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.time.Duration;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import org.egov.fieldwatch.TestSettings;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;

/** Names for area codes, from HCM's translated texts. */
class AreaNamesTest {
    private static final String TABLE = "(locale text, code text, message text, tenantid text, module text)";
    private EmbeddedPostgres postgres;
    private JdbcClient admin;
    private HcmDatabase hcm;
    private CampaignDay day;
    private AreaNames names;

    @BeforeEach
    void start() throws IOException {
        postgres = EmbeddedPostgres.start();
        admin = JdbcClient.create(postgres.getPostgresDatabase());
        admin.sql("""
                CREATE TABLE boundary_relationship (tenantid text, hierarchytype text, code text, ancestralmaterializedpath text);
                CREATE SCHEMA aa;
                CREATE TABLE aa.eg_cm_campaign_details (tenantid text, campaignnumber text, projectid text, hierarchytype text);
                CREATE TABLE aa.project (id text, tenantid text, projecthierarchy text);
                CREATE TABLE aa.project_address (projectid text, boundary text);
                INSERT INTO boundary_relationship VALUES ('aa', 'ADMIN', 'v/1', 'c|s1|d1|b1'), ('aa', 'ADMIN', 'v2', 'c|s1|d1|b1');
                INSERT INTO aa.eg_cm_campaign_details VALUES ('aa', 'CMP-1', 'root', 'ADMIN');
                INSERT INTO aa.project VALUES ('v1', 'aa', 'root.v1'), ('v2', 'aa', 'root.v2');
                INSERT INTO aa.project_address VALUES ('v1', 'v/1'), ('v2', 'v2');
                """).update();
        var properties = new FieldWatchProperties("made-up-salt-for-tests", ZoneId.of("Asia/Kolkata"), "aa", "CMP-1", LocalDate.of(2026, 1, 15),
                List.of("three", "four", "five"), List.of(), 0, 0, "postgresql://postgres:postgres@localhost:" + postgres.getPort() + "/postgres");
        day = new CampaignDay(properties, TestSettings.TUNING);
        hcm = new HcmDatabase(properties, day, TestSettings.TUNING);
        names = new AreaNames(properties, hcm, day, "en_IN", Duration.ofHours(1));
        day.load(List.of());
    }

    @AfterEach
    void stop() throws IOException {
        hcm.close();
        postgres.close();
    }

    private void texts(String table) {
        admin.sql("CREATE TABLE " + table + " " + TABLE).update();
        admin.sql("INSERT INTO " + table + " VALUES " + """
                    ('fr_IN', 'd1', 'Nord', 'aa', 'hcm-boundary-admin'), ('en_IN', 'd1', ' North ', 'aa', 'hcm-boundary-admin'),
                    ('fr_IN', 'v/1', 'Colline', 'aa', 'hcm-boundary-admin'), ('en_IN', 'b1', 'Not an area', 'aa', 'hcm-common'),
                    ('en_IN', 'v2', 'Of another state', 'bb', 'hcm-boundary-admin'),
                    ('fr_IN', 'TENANT_TENANTS_AA', 'Etat', 'aa', 'rainmaker-common'), ('en_IN', 'TENANT_TENANTS_AA', ' Made-up State ', 'aa', 'rainmaker-common'),
                    ('en_IN', 'TENANT_TENANTS_BB', 'Another state', 'aa', 'rainmaker-common')""").update();
    }

    @Test
    void takesTheSetLanguageFirstAndOnlyTheAreasAndTheNameOfThisState() {
        texts("aa.message");
        assertThat(names.of("d1/")).isNull(); // not loaded yet
        assertThat(names.ofTenant()).isNull();
        assertThat(names.isSettled()).isFalse();
        names.load();
        assertThat(names.isSettled()).isTrue();
        assertThat(names.ofTenant()).isEqualTo("Made-up State");
        assertThat(names.of("d1/")).isEqualTo("North");
        assertThat(names.of("d1/b1/v-1/")).isEqualTo("Colline"); // a slash inside a code is a dash in a path
        assertThat(names.of("d1/b1/")).isNull();
        assertThat(names.of("d1/b1/v2/")).isNull();
        assertThat(names.of(null)).isNull();
    }

    @Test
    void anEmptyTableOfTheStateDoesNotHideTheSharedOne() {
        admin.sql("CREATE TABLE aa.message " + TABLE).update();
        texts("public.message");
        names.load();
        assertThat(names.of("d1/")).isEqualTo("North");
    }

    @Test
    void withoutThatTableThereAreNoNamesAndTheChecksKeepReading() {
        names.load();
        assertThat(names.of("d1/")).isNull();
        assertThat(names.ofTenant()).isNull();
        assertThat(hcm.query("SELECT 1 AS one", (rs, n) -> rs.getInt("one"))).containsExactly(1); // a failed read would make this one rest
    }
}
