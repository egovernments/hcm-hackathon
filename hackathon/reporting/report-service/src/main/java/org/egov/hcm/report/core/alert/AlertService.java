package org.egov.hcm.report.core.alert;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.egov.hcm.report.core.Idempotency;
import org.egov.hcm.report.core.audit.Audit;
import org.egov.hcm.report.core.config.RoleAccess.HistoryVisibility;
import org.egov.hcm.report.core.config.TemplateCatalog.ColumnType;
import org.egov.hcm.report.core.config.TemplateCatalog.Layout;
import org.egov.hcm.report.core.scope.Identity;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.core.scope.ScopeResolver;
import org.egov.hcm.report.core.scope.ScopeService;
import org.egov.hcm.report.core.spec.ResolvedSheet;
import org.egov.hcm.report.core.spec.ResolvedSpec;
import org.egov.hcm.report.core.spec.SpecResolver;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.AlertInput;
import org.egov.hcm.report.model.AuditAction;
import org.egov.hcm.report.model.AuditEvent.ObjectTypeEnum;
import org.egov.hcm.report.model.AuditEvent.OutcomeEnum;
import org.egov.hcm.report.model.Channel;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.model.Feature;
import org.egov.hcm.report.model.ReportFormat;
import org.egov.hcm.report.model.ReportSpec;
import org.egov.hcm.report.model.RequestInfo;
import org.egov.hcm.report.port.ConfigPort;
import org.egov.hcm.report.store.AlertRepository;
import org.egov.hcm.report.store.AlertRepository.Alert;
import org.egov.hcm.report.store.Page;
import org.egov.hcm.report.store.ScheduleRepository.Area;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

@Component
public class AlertService {

    private static final Set<ColumnType> NUMERIC = Set.of(ColumnType.INTEGER, ColumnType.DECIMAL, ColumnType.PERCENT);

    private final ScopeService scopes;
    private final ScopeResolver resolver;
    private final SpecResolver specs;
    private final AlertRepository alerts;
    private final ConfigPort config;
    private final Idempotency idempotency;
    private final Audit audit;
    private final Clock clock;

    public AlertService(ScopeService scopes, ScopeResolver resolver, SpecResolver specs, AlertRepository alerts, ConfigPort config,
            Idempotency idempotency, Audit audit, Clock clock) {
        this.scopes = scopes;
        this.resolver = resolver;
        this.specs = specs;
        this.alerts = alerts;
        this.config = config;
        this.idempotency = idempotency;
        this.audit = audit;
        this.clock = clock;
    }

    @Transactional
    public Alert create(RequestInfo info, String key, AlertInput input) {
        ReportSpec spec = input.getSpec();
        Identity identity = Identity.of(info, spec.getTenantId());
        UUID owner = UUID.fromString(identity.uuid());
        String hash = idempotency.hash(input);
        Optional<Alert> first = alerts.findByKey(identity.tenantId(), owner, key);
        if (first.isPresent()) {
            return replayed(first.get(), hash);
        }
        ResolvedScope scope = scopes.resolve(identity, spec.getContextId(), spec.getBoundaryCodes(), ObjectTypeEnum.ALERT, null);
        requireFeature(scope);
        ResolvedSpec resolved = specs.resolve(spec.getFormat() == null ? spec.format(ReportFormat.XLSX) : spec, scope);
        sheet(resolved, input.getMeasure());
        checkChannels(resolved.templateCode(), input.getChannels());
        Instant now = clock.instant();
        LocalDate end = scope.campaign() == null ? null : scope.campaign().endDate();
        if (end != null && end.isBefore(LocalDate.ofInstant(now, ZoneOffset.UTC))) {
            throw new ReportException(ErrorCode.INVALID_REQUEST, "The request is not valid.", "The campaign has ended.",
                    Map.of("field", "alert.spec.contextId"));
        }
        Alert alert = new Alert(UUID.randomUUID(), scope.tenantId(), scope.contextId(), owner, scope.role().role(), scope.scopeKey(),
                resolved.toSpec(), input.getMeasure(), input.getOp().getValue(), input.getValue(),
                input.getRecipients().stream().distinct().toList(), input.getChannels().stream().map(Channel::getValue).toList(), "ACTIVE",
                end, List.of(), 0, null, null, key, hash, now);
        if (!alerts.insert(alert)) {
            return replayed(alerts.findByKey(identity.tenantId(), owner, key).orElseThrow(), hash);
        }
        audit.record(scope, AuditAction.ALERT_CREATED, ObjectTypeEnum.ALERT, alert.id().toString(), OutcomeEnum.SUCCESS, null,
                alert.recipients(), Map.of("measure", alert.measure()));
        return alerts.find(alert.id(), alert.tenantId()).orElseThrow();
    }

    public Page<Alert> search(Identity identity, String contextId, List<String> statuses, boolean mine, int limit, int offset) {
        List<Area> areas = new ArrayList<>();
        if (contextId != null) {
            areas.add(area(resolver.resolve(identity, contextId)));
        } else {
            resolver.contexts(identity).forEach(id -> {
                try {
                    areas.add(area(resolver.resolve(identity, id)));
                } catch (ReportException e) {
                    if (e.code() != ErrorCode.SCOPE_DENIED) {
                        throw e;
                    }
                }
            });
            if (areas.isEmpty()) {
                throw new ReportException(ErrorCode.SCOPE_DENIED, "You have no reporting access.",
                        "No campaign gives you reporting access.", Map.of());
            }
        }
        return alerts.search(identity.tenantId(), UUID.fromString(identity.uuid()), areas, statuses, mine, limit, offset);
    }

    @Transactional
    public Alert cancel(Identity identity, UUID id) {
        Alert found = alerts.find(id, identity.tenantId()).orElseThrow(AlertService::notFound);
        ResolvedScope scope;
        try {
            scope = resolver.resolve(identity, found.contextId());
        } catch (ReportException e) {
            throw e.code() == ErrorCode.SCOPE_DENIED ? notFound() : e;
        }
        if (!found.owner().toString().equals(identity.uuid())) {
            if (scope.role().historyVisibility() != HistoryVisibility.SCOPE || !scope.scopeKey().equals(found.scopeKey())) {
                throw notFound();
            }
            throw new ReportException(ErrorCode.FEATURE_NOT_ALLOWED, "Only the owner can cancel this alert.",
                    "The alert belongs to another user.", Map.of("feature", Feature.ALERT.getValue()));
        }
        if (alerts.finish(id, found.tenantId(), "CANCELLED")) {
            audit.record(scope, AuditAction.ALERT_CANCELLED, ObjectTypeEnum.ALERT, id.toString(), OutcomeEnum.SUCCESS, null, List.of(), Map.of());
        }
        return alerts.find(id, found.tenantId()).orElseThrow();
    }

    static void requireFeature(ResolvedScope scope) {
        if (!scope.role().features().contains(Feature.ALERT)) {
            throw new ReportException(ErrorCode.FEATURE_NOT_ALLOWED, "Your role cannot use this feature.",
                    "Alerts are not enabled for your role.", Map.of("feature", Feature.ALERT.getValue()));
        }
    }

    static ResolvedSheet sheet(ResolvedSpec spec, String measure) {
        return spec.sheets().stream().filter(s -> s.layout() != Layout.PIVOT && s.splitBy() == null)
                .filter(s -> s.column(measure).filter(c -> NUMERIC.contains(c.definition().type()) && c.repeatPer() == null
                        && c.definition().personalData() == null).isPresent())
                .findFirst().orElseThrow(() -> ReportException.invalidSpec("The report has no such number to watch.", Map.of("field", "measure")));
    }

    private void checkChannels(String templateCode, Collection<Channel> channels) {
        List<String> offered = Optional.ofNullable(templateCode).flatMap(config::template).map(t -> t.delivery().channels())
                .orElse(config.settings().defaults().delivery().channels());
        channels.stream().filter(c -> !offered.contains(c.getValue())).findFirst().ifPresent(c -> {
            throw new ReportException(ErrorCode.FEATURE_NOT_ALLOWED, "This channel is not allowed.",
                    "This report cannot be delivered on this channel.", Map.of("channel", c.getValue()));
        });
    }

    private static Alert replayed(Alert alert, String hash) {
        if (!hash.equals(alert.requestHash())) {
            throw Idempotency.conflict(alert.idempotencyKey());
        }
        return alert;
    }

    private static Area area(ResolvedScope scope) {
        return new Area(scope.contextId(), scope.scopeKey(), scope.role().historyVisibility());
    }

    private static ReportException notFound() {
        return new ReportException(ErrorCode.NOT_FOUND, "Not found.", "No alert with this id.", Map.of());
    }
}
