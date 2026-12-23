package org.egov.fieldwatch.engine;

import java.time.Duration;
import java.util.List;
import org.egov.fieldwatch.TestSettings;
import org.egov.fieldwatch.checks.Delivery;
import org.egov.fieldwatch.config.FieldWatchProperties;

/** Gives the engine a day of MADE-UP visits, as if it had read them from HCM. Only for tests and the local demo. */
public final class MadeUpDay {
    private MadeUpDay() {}

    public static void load(CampaignDay day, List<Delivery> deliveries) {
        day.load(deliveries, null);
    }

    public static CampaignDay day(FieldWatchProperties properties) {
        return new CampaignDay(properties, TestSettings.TUNING);
    }

    /** A made-up HCM database that needs no rest after a failed read. */
    public static HcmDatabase hcm(FieldWatchProperties properties, CampaignDay day) {
        HcmDatabase hcm = new HcmDatabase(properties, day, TestSettings.TUNING);
        hcm.rest = Duration.ZERO;
        return hcm;
    }

    public static void close(HcmDatabase hcm) {
        hcm.close();
    }
}
