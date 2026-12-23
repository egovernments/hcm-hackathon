package org.egov.hcm.report.core.run;

import java.util.List;
import org.egov.hcm.report.core.notification.NotificationService;
import org.egov.hcm.report.store.RunRepository.Run;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/** Tells the owner of a run how it ended. A notification that cannot be written never changes the run. */
@Component
class RunNotifier {

    private static final Logger log = LoggerFactory.getLogger(RunNotifier.class);
    private static final String OBJECT = "REPORT_RUN";

    private final NotificationService notifications;

    RunNotifier(NotificationService notifications) {
        this.notifications = notifications;
    }

    void ready(Run run) {
        send(run, "REPORT_READY", "HCM_NOTIFY_REPORT_READY_TITLE", "Your report is ready.");
    }

    void failed(Run run) {
        send(run, "REPORT_FAILED", "HCM_NOTIFY_REPORT_FAILED_TITLE", "Your report could not be created.");
    }

    private void send(Run run, String event, String titleCode, String text) {
        try {
            notifications.notify(run.tenantId(), List.of(run.owner()), event, titleCode, text,
                    new NotificationService.ObjectRef(OBJECT, run.id()), null);
        } catch (RuntimeException e) {
            log.warn("run={} notification not written event={} cause={}", run.id(), event, e.getClass().getSimpleName());
        }
    }
}
