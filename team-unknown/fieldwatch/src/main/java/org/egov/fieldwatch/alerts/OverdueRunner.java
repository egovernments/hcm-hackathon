package org.egov.fieldwatch.alerts;

import java.time.Instant;
import lombok.extern.slf4j.Slf4j;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.engine.AreaNames;
import org.egov.fieldwatch.engine.CampaignDay;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Looks often whether a flag has been open for too long. Apart from the other emails, so a problem with them never holds it back. */
@Slf4j
@Component
class OverdueRunner {
    private final CampaignDay day;
    private final FieldWatchProperties properties;
    private final AreaNames names;
    private final OverdueSender sender;

    OverdueRunner(CampaignDay day, FieldWatchProperties properties, AreaNames names, OverdueSender sender) {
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
            log.error("Run for overdue flags failed, will retry: {}", e.getMessage());
        }
    }
}
