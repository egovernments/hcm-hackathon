package org.egov.fieldwatch.alerts;

import java.time.Instant;
import org.egov.fieldwatch.engine.CampaignDay;
import org.egov.fieldwatch.store.FindingStore;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Escalates late flags, then sends what is waiting. */
@Component
class AlertRunner {
    private static final Logger log = LoggerFactory.getLogger(AlertRunner.class);

    private final CampaignDay day;
    private final FindingStore store;
    private final AlertSender sender;

    AlertRunner(CampaignDay day, FindingStore store, AlertSender sender) {
        this.day = day;
        this.store = store;
        this.sender = sender;
    }

    @Scheduled(fixedDelayString = "${fieldwatch.run-every-ms}")
    void tick() {
        if (!day.isLoaded()) return;
        try {
            Instant now = day.now();
            int late = store.escalate(now);
            if (late > 0) log.info("Escalated {} flags", late);
            sender.send(now, Instant.now());
        } catch (Exception e) {
            log.error("Alert run failed, will retry: {}", e.getMessage());
        }
    }
}
