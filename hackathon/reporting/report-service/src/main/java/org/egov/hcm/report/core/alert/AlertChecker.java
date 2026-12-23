package org.egov.hcm.report.core.alert;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.UUID;
import org.egov.hcm.report.core.audit.Audit;
import org.egov.hcm.report.core.insight.FigureReader;
import org.egov.hcm.report.core.insight.FigureReader.Row;
import org.egov.hcm.report.core.notification.NotificationService;
import org.egov.hcm.report.core.notification.NotificationService.ObjectRef;
import org.egov.hcm.report.core.run.RunAccess;
import org.egov.hcm.report.core.run.RunAccess.Subject;
import org.egov.hcm.report.core.scope.Identity;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.core.scope.ScopeResolver;
import org.egov.hcm.report.core.spec.ResolvedSpec;
import org.egov.hcm.report.core.spec.SpecResolver;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.AuditAction;
import org.egov.hcm.report.model.AuditEvent.ObjectTypeEnum;
import org.egov.hcm.report.model.AuditEvent.OutcomeEnum;
import org.egov.hcm.report.model.NotificationEventType;
import org.egov.hcm.report.model.NotificationObjectRef;
import org.egov.hcm.report.port.UserDirectoryPort;
import org.egov.hcm.report.store.AlertRepository;
import org.egov.hcm.report.store.AlertRepository.Alert;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

@Component
public class AlertChecker {

    private static final Logger log = LoggerFactory.getLogger(AlertChecker.class);

    private final AlertRepository alerts;
    private final UserDirectoryPort directory;
    private final ScopeResolver scopes;
    private final SpecResolver specs;
    private final FigureReader figures;
    private final RunAccess access;
    private final NotificationService notifications;
    private final Audit audit;
    private final Clock clock;

    public AlertChecker(AlertRepository alerts, UserDirectoryPort directory, ScopeResolver scopes, SpecResolver specs, FigureReader figures,
            RunAccess access, NotificationService notifications, Audit audit, Clock clock) {
        this.alerts = alerts;
        this.directory = directory;
        this.scopes = scopes;
        this.specs = specs;
        this.figures = figures;
        this.access = access;
        this.notifications = notifications;
        this.audit = audit;
        this.clock = clock;
    }

    public void check(String tenantId, String contextId) {
        for (Alert alert : alerts.active(tenantId, contextId)) {
            try {
                check(alert);
            } catch (RuntimeException e) {
                log.warn("alert={} not checked cause={}", alert.id(), e instanceof ReportException known ? known.code() : e.getClass().getSimpleName());
            }
        }
    }

    private void check(Alert alert) {
        ResolvedScope scope = scopes.resolve(new Identity(alert.owner().toString(), alert.tenantId(),
                directory.roles(alert.tenantId(), alert.owner().toString())), alert.contextId());
        AlertService.requireFeature(scope);
        Instant now = clock.instant();
        LocalDate end = scope.campaign() == null ? null : scope.campaign().endDate();
        if (end != null && end.isBefore(LocalDate.ofInstant(now, ZoneOffset.UTC))) {
            alerts.finish(alert.id(), alert.tenantId(), "ENDED");
            return;
        }
        ResolvedSpec spec = specs.resolve(alert.spec(), scope);
        Set<String> crossed = new TreeSet<>();
        figures.each(spec, AlertService.sheet(spec, alert.measure()), row -> {
            BigDecimal value = row.number(alert.measure());
            if (value != null && crosses(value.compareTo(alert.value()), alert.op())) {
                crossed.add(key(row));
            }
        });
        boolean fired = !alert.crossed().containsAll(crossed);
        if (alerts.checked(alert, List.copyOf(crossed), end, fired, now) && fired) {
            fire(alert, scope);
        }
    }

    private void fire(Alert alert, ResolvedScope scope) {
        Subject subject = new Subject(alert.tenantId(), alert.contextId(), alert.roleCode(), scope.scopeKey(), alert.spec());
        List<UUID> told = new ArrayList<>();
        for (UUID recipient : new LinkedHashSet<>(alert.recipients())) {
            try {
                if (recipient.equals(alert.owner()) || access.covers(alert.tenantId(), recipient, subject)) {
                    notifications.notify(alert.tenantId(), List.of(recipient), NotificationEventType.ALERT_FIRED.getValue(),
                            "HCM_NOTIFY_ALERT_FIRED_TITLE", "A figure you watch has crossed its limit.",
                            new ObjectRef(NotificationObjectRef.TypeEnum.ALERT.getValue(), alert.id()), Long.toString(alert.version()),
                            alert.channels(), false);
                    told.add(recipient);
                }
            } catch (RuntimeException e) {
                log.warn("alert={} notification not sent cause={}", alert.id(), e.getClass().getSimpleName());
            }
        }
        audit.record(scope, AuditAction.ALERT_FIRED, ObjectTypeEnum.ALERT, alert.id().toString(), OutcomeEnum.SUCCESS, null, told,
                Map.of("measure", alert.measure()));
    }

    static boolean crosses(int order, String op) {
        return switch (op) {
            case "LT" -> order < 0;
            case "LTE" -> order <= 0;
            case "GT" -> order > 0;
            default -> order >= 0;
        };
    }

    // The row's place and its text values; figures change without making it another row.
    private static String key(Row row) {
        StringBuilder text = new StringBuilder(String.join("/", row.path()));
        new TreeMap<>(row.values()).forEach((name, value) -> {
            if (value != null && (!(value instanceof Number) || "cycle".equals(name))) {
                text.append('|').append(name).append('=').append(value);
            }
        });
        return UUID.nameUUIDFromBytes(text.toString().getBytes(StandardCharsets.UTF_8)).toString();
    }
}
