package org.egov.fieldwatch.alerts;

import java.time.Instant;
import lombok.extern.slf4j.Slf4j;
import org.egov.fieldwatch.engine.CampaignDay;
import org.egov.fieldwatch.store.FindingStore;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Escalates late flags, then sends what is waiting. */
@Slf4j
@Component
class AlertRunner {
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
