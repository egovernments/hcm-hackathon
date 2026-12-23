package org.egov.fieldwatch.engine;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import org.egov.fieldwatch.TestSettings;
import org.egov.fieldwatch.config.FieldWatchProperties;

/** HCM's database for tests: campaign CMP-1 of the state aa on 15 January 2026, in a made-up Postgres. */
public final class TestHcm {
    private TestHcm() {}

    public static HcmDatabase over(EmbeddedPostgres postgres) {
        var properties = new FieldWatchProperties("made-up-salt-for-tests", ZoneId.of("Asia/Kolkata"), "aa", "CMP-1", LocalDate.of(2026, 1, 15),
                List.of("three", "four", "five"), List.of(), 0, 0,
                "postgresql://postgres:postgres@localhost:" + postgres.getPort() + "/postgres");
        return new HcmDatabase(properties, new CampaignDay(properties, TestSettings.TUNING), TestSettings.TUNING);
    }

    public static void close(HcmDatabase hcm) {
        hcm.close();
    }
}
