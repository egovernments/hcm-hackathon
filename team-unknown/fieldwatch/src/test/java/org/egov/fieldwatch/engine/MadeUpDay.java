package org.egov.fieldwatch.engine;

import java.util.List;
import org.egov.fieldwatch.checks.Delivery;

/** Gives the engine a day of MADE-UP visits, as if it had read them from HCM. Only for the local demo. */
public final class MadeUpDay {
    private MadeUpDay() {}

    public static void load(CampaignDay day, List<Delivery> deliveries) {
        day.load(deliveries);
    }
}
