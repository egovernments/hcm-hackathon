package org.egov.hcm.report.core.run;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.egov.hcm.report.core.notification.NotificationService;
import org.egov.hcm.report.core.notification.NotificationService.ObjectRef;
import org.egov.hcm.report.model.NotificationEventType;
import org.egov.hcm.report.model.NotificationObjectRef;
import org.egov.hcm.report.model.RunStatus;
import org.egov.hcm.report.store.RunRepository;
import org.egov.hcm.report.store.RunRepository.Run;
import org.egov.hcm.report.store.ScheduleRepository;
import org.egov.hcm.report.store.ScheduleRepository.Schedule;
import org.egov.hcm.report.store.ShareRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

// ponytail: sent after the status is stored, so a crash in between loses the message; an outbox row would close that gap.
@Component
public class RunNotifier {

    private static final Logger log = LoggerFactory.getLogger(RunNotifier.class);

    private final NotificationService notifications;
    private final RunRepository runs;
    private final ScheduleRepository schedules;
    private final ShareRepository shares;
    private final RunAccess access;

    public RunNotifier(NotificationService notifications, RunRepository runs, ScheduleRepository schedules, ShareRepository shares,
            RunAccess access) {
        this.notifications = notifications;
        this.runs = runs;
        this.schedules = schedules;
        this.shares = shares;
        this.access = access;
    }

    public void finished(String tenantId, UUID runId) {
        quietly("run", runId, () -> runs.findForExecution(runId, tenantId).ifPresent(run -> {
            Optional<Schedule> schedule = Optional.ofNullable(run.scheduleId()).flatMap(id -> schedules.find(id, tenantId));
            List<String> channels = schedule.map(Schedule::channels).orElse(null);
            if (RunStatus.COMPLETED.getValue().equals(run.status())) {
                quietly("run", runId, () -> ready(run, run.owner(), channels));
                schedule.map(Schedule::recipients).orElse(List.of()).stream().filter(r -> !r.equals(run.owner())).distinct()
                        .forEach(recipient -> quietly("run", runId, () -> scheduled(run, recipient, channels)));
            } else if (RunStatus.FAILED.getValue().equals(run.status())) {
                notifications.notify(tenantId, List.of(run.owner()), NotificationEventType.REPORT_FAILED.getValue(),
                        "HCM_NOTIFY_REPORT_FAILED_TITLE", "Your report could not be made.", runRef(run.id()), channels);
            }
        }));
    }

    public void suspended(String tenantId, UUID scheduleId, UUID owner) {
        quietly("schedule", scheduleId, () -> notifications.notify(tenantId, List.of(owner),
                NotificationEventType.SCHEDULE_SUSPENDED.getValue(), "HCM_NOTIFY_SCHEDULE_SUSPENDED_TITLE",
                "Your scheduled report was stopped because it can no longer run with your access.",
                new ObjectRef(NotificationObjectRef.TypeEnum.SCHEDULE.getValue(), scheduleId), null));
    }

    static ObjectRef runRef(UUID runId) {
        return new ObjectRef(NotificationObjectRef.TypeEnum.REPORT_RUN.getValue(), runId);
    }

    private void scheduled(Run run, UUID recipient, List<String> channels) {
        if (!access.covers(run.tenantId(), recipient, run)) {
            log.info("run={} not sent to a recipient whose access does not cover it", run.id());
            return;
        }
        shares.add(run.id(), run.tenantId(), run.id(), recipient, run.owner(), Instant.now());
        ready(run, recipient, channels);
    }

    private void ready(Run run, UUID recipient, List<String> channels) {
        notifications.notify(run.tenantId(), List.of(recipient), NotificationEventType.REPORT_READY.getValue(),
                "HCM_NOTIFY_REPORT_READY_TITLE", "Your report is ready.", runRef(run.id()), channels);
    }

    private static void quietly(String kind, UUID id, Runnable send) {
        try {
            send.run();
        } catch (RuntimeException e) {
            log.warn("{}={} notification not sent cause={}", kind, id, e.getClass().getSimpleName());
        }
    }
}
