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

/** The environment's name, from HCM's translated texts. */
class EnvironmentNameTest {
    private static final String TABLE = "(locale text, code text, message text, tenantid text, module text)";
    private EmbeddedPostgres postgres;
    private JdbcClient admin;
    private FieldWatchProperties properties;
    private CampaignDay day;
    private HcmDatabase hcm;

    @BeforeEach
    void start() throws IOException {
        postgres = EmbeddedPostgres.start();
        admin = JdbcClient.create(postgres.getPostgresDatabase());
        admin.sql("CREATE SCHEMA aa").update();
        properties = new FieldWatchProperties("made-up-salt-for-tests", ZoneId.of("Asia/Kolkata"), "aa", "CMP-1", LocalDate.of(2026, 1, 15),
                List.of("three", "four", "five"), List.of(), 0, 0, "postgresql://postgres:postgres@localhost:" + postgres.getPort() + "/postgres");
        day = new CampaignDay(properties, TestSettings.TUNING);
        hcm = new HcmDatabase(properties, day, TestSettings.TUNING);
        day.load(List.of());
    }

    @AfterEach
    void stop() throws IOException {
        hcm.close();
        postgres.close();
    }

    private EnvironmentName name(String set) {
        return new EnvironmentName(properties, hcm, day, set, "en_IN", Duration.ofHours(1));
    }

    private void texts(String table) {
        admin.sql("CREATE TABLE " + table + " " + TABLE).update();
        admin.sql("INSERT INTO " + table + " VALUES " + """
                    ('fr_IN', 'TENANT_TENANTS_AA', 'Etat', 'aa', 'rainmaker-common'), ('en_IN', 'TENANT_TENANTS_AA', ' Made-up State ', 'aa', 'rainmaker-common'),
                    ('en_IN', 'TENANT_TENANTS_BB', 'Another state', 'aa', 'rainmaker-common')""").update();
    }

    @Test
    void isWhatHcmShowsForThisTenantUnlessOneIsSet() {
        texts("aa.message");
        EnvironmentName name = name("");
        assertThat(name.get()).isEqualTo("FieldWatch"); // not loaded yet
        name.load();
        assertThat(name.get()).isEqualTo("Made-up State");
        EnvironmentName set = name(" Made-up UAT ");
        set.load();
        assertThat(set.get()).isEqualTo("Made-up UAT");
    }

    @Test
    void anEmptyTableOfTheStateDoesNotHideTheSharedOne() {
        admin.sql("CREATE TABLE aa.message " + TABLE).update();
        texts("public.message");
        EnvironmentName name = name("");
        name.load();
        assertThat(name.get()).isEqualTo("Made-up State");
    }

    @Test
    void withoutThatTableFieldWatchSignsAndTheChecksKeepReading() {
        EnvironmentName name = name("");
        name.load();
        assertThat(name.get()).isEqualTo("FieldWatch");
        assertThat(hcm.query("SELECT 1 AS one", (rs, n) -> rs.getInt("one"))).containsExactly(1);
    }
}
