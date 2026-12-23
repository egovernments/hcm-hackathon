package org.egov.fieldwatch.ai;

import java.time.Duration;
import java.time.LocalDate;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * When the numbers of the campaign are read from HCM.
 *
 * @param every        the wait between two reads while records still arrive, and after a failed read
 * @param days         how many days of a campaign are read, counted back from its last one
 * @param lastCampaign number of the campaign before this one in the same state, or empty
 * @param lastDay      the last day of that campaign
 */
@ConfigurationProperties("fieldwatch.figures")
record FigureProperties(Duration every, int days, String lastCampaign, LocalDate lastDay) {
    FigureProperties {
        if (days < 1) throw new IllegalStateException("FIELDWATCH_FIGURES_DAYS must be 1 or more");
        if (hasLast(lastCampaign) != (lastDay != null)) throw new IllegalStateException("Set FIELDWATCH_LAST_CAMPAIGN and FIELDWATCH_LAST_CAMPAIGN_DAY together");
    }

    boolean hasLast() {
        return hasLast(lastCampaign);
    }

    private static boolean hasLast(String campaign) {
        return campaign != null && !campaign.isBlank();
    }
}
