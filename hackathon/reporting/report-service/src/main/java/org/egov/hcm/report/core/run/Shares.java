package org.egov.hcm.report.core.run;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.egov.hcm.report.core.audit.Audit;
import org.egov.hcm.report.core.notification.NotificationService;
import org.egov.hcm.report.core.notification.NotificationService.Delivery;
import org.egov.hcm.report.core.run.RunService.Visible;
import org.egov.hcm.report.core.scope.Identity;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.AuditAction;
import org.egov.hcm.report.model.AuditEvent.ObjectTypeEnum;
import org.egov.hcm.report.model.AuditEvent.OutcomeEnum;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.model.Feature;
import org.egov.hcm.report.model.NotificationEventType;
import org.egov.hcm.report.model.RunStatus;
import org.egov.hcm.report.store.NotificationRepository.ChannelStatus;
import org.egov.hcm.report.store.RunRepository.Run;
import org.egov.hcm.report.store.ShareRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

@Component
public class Shares {

    private static final Logger log = LoggerFactory.getLogger(Shares.class);

    public record Sent(UUID recipient, List<ChannelStatus> channels) {

        public boolean delivered() {
            return !channels.isEmpty() && channels.stream().noneMatch(c -> "FAILED".equals(c.status()));
        }
    }

    public record Share(UUID id, UUID runId, UUID sharedBy, Instant createdAt, List<Sent> recipients) {
    }

    private final RunService runs;
    private final RunAccess access;
    private final ShareRepository shares;
    private final NotificationService notifications;
    private final Audit audit;

    public Shares(RunService runs, RunAccess access, ShareRepository shares, NotificationService notifications, Audit audit) {
        this.runs = runs;
        this.access = access;
        this.shares = shares;
        this.notifications = notifications;
        this.audit = audit;
    }

    public Share share(Identity identity, UUID runId, List<UUID> recipients, List<String> channels) {
        Visible seen = runs.visible(identity, runId);
        ResolvedScope scope = seen.scope();
        Run run = seen.run();
        if (!scope.role().features().contains(Feature.SHARE)) {
            throw new ReportException(ErrorCode.FEATURE_NOT_ALLOWED, "Your role cannot use this feature.",
                    "Sharing is not enabled for your role.", Map.of("feature", Feature.SHARE.getValue()));
        }
        UUID caller = UUID.fromString(identity.uuid());
        if (run.isPrivate() && !run.owner().equals(caller)) {
            throw new ReportException(ErrorCode.FEATURE_NOT_ALLOWED, "You cannot share this report.",
                    "Only the owner can share a private report.", Map.of());
        }
        if (!run.scopeKey().equals(scope.scopeKey()) && !access.covers(run.tenantId(), caller, run)) {
            throw new ReportException(ErrorCode.OUT_OF_SCOPE, "This report was made with access you no longer have.",
                    "Generate the report again for your current areas.", Map.of("contextId", run.contextId()));
        }
        if (!RunStatus.COMPLETED.getValue().equals(run.status())) {
            throw new ReportException(ErrorCode.RUN_NOT_READY, "The report is not ready.",
                    "A report can be shared when the run is COMPLETED.", Map.of("status", run.status()));
        }
        UUID shareId = UUID.randomUUID();
        Instant now = Instant.now();
        List<Sent> sent = new ArrayList<>();
        for (UUID recipient : recipients.stream().distinct().toList()) {
            sent.add(new Sent(recipient, send(shareId, run, caller, recipient, channels, now)));
        }
        long delivered = sent.stream().filter(Sent::delivered).count();
        audit.record(scope, AuditAction.REPORT_SHARED, ObjectTypeEnum.REPORT_RUN, runId.toString(), OutcomeEnum.SUCCESS, null,
                sent.stream().map(Sent::recipient).toList(), Map.of("shareId", shareId.toString(), "sent", delivered,
                        "failed", sent.size() - delivered));
        return new Share(shareId, runId, caller, now, sent);
    }

    private List<ChannelStatus> send(UUID shareId, Run run, UUID caller, UUID recipient, List<String> channels, Instant now) {
        try {
            if (!access.covers(run.tenantId(), recipient, run)) {
                return List.of();
            }
            shares.add(shareId, run.tenantId(), run.id(), recipient, caller, now);
            List<Delivery> delivery = notifications.notify(run.tenantId(), List.of(recipient),
                    NotificationEventType.REPORT_SHARED.getValue(), "HCM_NOTIFY_REPORT_SHARED_TITLE",
                    "A report was shared with you.", RunNotifier.runRef(run.id()), caller.toString(), channels, true);
            return delivery.getFirst().channels();
        } catch (RuntimeException e) {
            log.warn("share={} run={} not sent cause={}", shareId, run.id(), e.getClass().getSimpleName());
            return List.of();
        }
    }
}
