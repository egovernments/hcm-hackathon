package org.egov.fieldwatch.engine;

import static org.assertj.core.api.Assertions.assertThat;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import org.egov.fieldwatch.TestSettings;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;

/** When the campaign starts and ends, read from a made-up HCM database. */
class CampaignDatesTest {
    private EmbeddedPostgres postgres;
    private JdbcClient admin;
    private HcmDatabase hcm;
    private CampaignDates dates;

    @BeforeEach
    void start() throws IOException {
        postgres = EmbeddedPostgres.start();
        admin = JdbcClient.create(postgres.getPostgresDatabase());
        admin.sql("CREATE SCHEMA aa").update();
        var properties = new FieldWatchProperties("made-up-salt-for-tests", ZoneId.of("Asia/Kolkata"), "aa", "CMP-1", LocalDate.of(2026, 1, 15),
                List.of("three", "four", "five"), List.of(), 0, 0, "postgresql://postgres:postgres@localhost:" + postgres.getPort() + "/postgres");
        hcm = new HcmDatabase(properties, new CampaignDay(properties, TestSettings.TUNING), TestSettings.TUNING);
        hcm.rest = Duration.ZERO;
        dates = new CampaignDates(properties, hcm);
    }

    @AfterEach
    void stop() throws IOException {
        hcm.close();
        postgres.close();
    }

    private void campaigns(String columns, String rows) {
        admin.sql("CREATE TABLE aa.eg_cm_campaign_details (tenantid text, campaignnumber text" + columns + ")").update();
        admin.sql("INSERT INTO aa.eg_cm_campaign_details VALUES " + rows).update();
    }

    @Test
    void theFirstAndTheLastMomentBelongToTheCampaign() {
        campaigns(", startdate bigint, enddate bigint", "('aa', 'CMP-1', 1000, 5000), ('aa', 'CMP-2', 1, 9000), ('bb', 'CMP-1', 2, 8000)");
        CampaignDates.Dates found = dates.find().orElseThrow();
        assertThat(found).isEqualTo(new CampaignDates.Dates(1000L, 5000L));
        assertThat(List.of(999, 1000, 5000, 5001)).extracting(ms -> found.include(Instant.ofEpochMilli(ms))).containsExactly(false, true, true, false);
    }

    @Test
    void aLongerCampaignIsNoticedAndAFailedReadKeepsTheLastDates() {
        campaigns(", startdate bigint, enddate bigint", "('aa', 'CMP-1', 1000, 5000)");
        assertThat(dates.find().orElseThrow().end()).isEqualTo(5000);
        admin.sql("UPDATE aa.eg_cm_campaign_details SET enddate = 7000").update();
        assertThat(dates.find().orElseThrow().end()).as("nobody waits for HCM").isEqualTo(5000);
        dates.refresh();
        assertThat(dates.find().orElseThrow().end()).isEqualTo(7000);
        admin.sql("DROP TABLE aa.eg_cm_campaign_details").update();
        dates.refresh();
        assertThat(dates.find().orElseThrow().end()).isEqualTo(7000);
    }

    @Test
    void untilHcmAnswersTheyAreNotKnown() {
        assertThat(dates.find()).isEmpty();
        campaigns(", startdate bigint, enddate bigint", "('aa', 'CMP-1', 1000, 5000)");
        assertThat(dates.find()).contains(new CampaignDates.Dates(1000L, 5000L));
    }

    @Test
    void withoutDatesInHcmTheCampaignNeverCountsAsRunning() {
        campaigns("", "('aa', 'CMP-1')");
        assertThat(dates.find().orElseThrow()).isEqualTo(new CampaignDates.Dates(null, null));
        assertThat(dates.find().orElseThrow().include(Instant.now())).isFalse();
        assertThat(new CampaignDates.Dates(1L, null).include(Instant.now())).isFalse();
    }
}
