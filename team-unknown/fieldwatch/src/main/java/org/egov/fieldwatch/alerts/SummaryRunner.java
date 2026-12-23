package org.egov.fieldwatch.alerts;

import java.time.Instant;
import lombok.extern.slf4j.Slf4j;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.engine.AreaNames;
import org.egov.fieldwatch.engine.CampaignDay;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Looks often whether a summary is due. Apart from the alerts, so a problem with them never holds it back. */
@Slf4j
@Component
class SummaryRunner {
    private final CampaignDay day;
    private final FieldWatchProperties properties;
    private final AreaNames names;
    private final SummarySender sender;

    SummaryRunner(CampaignDay day, FieldWatchProperties properties, AreaNames names, SummarySender sender) {
        this.day = day;
        this.properties = properties;
        this.names = names;
        this.sender = sender;
    }

    @Scheduled(fixedDelayString = "${fieldwatch.run-every-ms}")
    void tick() {
        // The clock of a replayed day starts when the day is loaded. Without such a day it is the real time.
        if (properties.day() != null && !day.isLoaded() || !names.isSettled()) return;
        try {
            sender.send(day.now(), Instant.now());
        } catch (Exception e) {
            log.error("Summary run failed, will retry: {}", e.getMessage());
        }
    }
}
