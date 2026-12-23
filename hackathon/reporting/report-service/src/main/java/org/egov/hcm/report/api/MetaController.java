package org.egov.hcm.report.api;

import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Function;
import org.egov.hcm.report.core.config.Limits;
import org.egov.hcm.report.core.config.RoleAccess;
import org.egov.hcm.report.core.config.TemplateCatalog.Defaults;
import org.egov.hcm.report.core.config.TemplateCatalog.Template;
import org.egov.hcm.report.core.scope.Identity;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.core.scope.ScopeResolver;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.AuditAction;
import org.egov.hcm.report.model.AuditEvent;
import org.egov.hcm.report.model.AuditSearchRequest;
import org.egov.hcm.report.model.AuditSearchRequestCriteria;
import org.egov.hcm.report.model.AuditSearchResponse;
import org.egov.hcm.report.model.Channel;
import org.egov.hcm.report.model.ContextSearchRequest;
import org.egov.hcm.report.model.ContextSearchResponse;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.model.Feature;
import org.egov.hcm.report.model.ReportFormat;
import org.egov.hcm.report.model.RequestInfo;
import org.egov.hcm.report.model.ResolvedContext;
import org.egov.hcm.report.model.ResolvedContextBoundaryRootsInner;
import org.egov.hcm.report.model.ResolvedContextLimits;
import org.egov.hcm.report.model.ResolvedContextLimitsRowLimitsInner;
import org.egov.hcm.report.model.ResolvedContextRole;
import org.egov.hcm.report.model.ResponseInfo;
import org.egov.hcm.report.model.ScheduleType;
import org.egov.hcm.report.port.ConfigPort;
import org.egov.hcm.report.store.AuditRepository;
import org.egov.hcm.report.store.Page;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class MetaController implements MetaApi {

    private final ScopeResolver resolver;
    private final ConfigPort config;
    private final int notificationPollSeconds;
    private final AuditRepository audit;

    public MetaController(ScopeResolver resolver, ConfigPort config,
            @Value("${report.notifications.poll-seconds}") int notificationPollSeconds, AuditRepository audit) {
        this.resolver = resolver;
        this.config = config;
        this.notificationPollSeconds = notificationPollSeconds;
        this.audit = audit;
    }

    @Override
    public ResponseEntity<AuditSearchResponse> searchAudit(AuditSearchRequest request) {
        AuditSearchRequestCriteria criteria = request.getCriteria();
        ResolvedScope scope = resolver.resolve(Identity.of(request.getRequestInfo(), criteria.getTenantId()),
                criteria.getContextId());
        if (!scope.role().features().contains(Feature.AUDIT)) {
            throw new ReportException(ErrorCode.FEATURE_NOT_ALLOWED, "Your role cannot use this feature.",
                    "The audit trail is not enabled for your role.", Map.of("feature", Feature.AUDIT.getValue()));
        }
        Page<AuditRepository.Event> page = audit.search(new AuditRepository.Query(scope.tenantId(), scope.contextId(),
                scope.scopeKey(), criteria.getActor(),
                criteria.getActions() == null ? null : criteria.getActions().stream().map(AuditAction::getValue).toList(),
                criteria.getObjectId(),
                criteria.getFrom() == null ? null : criteria.getFrom().toInstant(),
                criteria.getTo() == null ? null : criteria.getTo().toInstant(),
                request.getLimit() == null ? 20 : request.getLimit(), request.getOffset() == null ? 0 : request.getOffset()));
        RequestInfo info = request.getRequestInfo();
        ResponseInfo responseInfo = new ResponseInfo(ResponseInfo.StatusEnum.SUCCESSFUL)
                .apiId(info.getApiId()).ver(info.getVer()).msgId(info.getMsgId())
                .resMsgId(UUID.randomUUID().toString()).ts(System.currentTimeMillis());
        return ResponseEntity.ok(new AuditSearchResponse(responseInfo,
                page.items().stream().map(MetaController::auditEvent).toList(), Math.toIntExact(page.totalCount())));
    }

    private static AuditEvent auditEvent(AuditRepository.Event e) {
        return new AuditEvent(e.id(), OffsetDateTime.ofInstant(e.at(), ZoneOffset.UTC), e.actor(),
                AuditAction.fromValue(e.action()), AuditEvent.ObjectTypeEnum.fromValue(e.objectType()), e.objectId(),
                e.scopeKey(), AuditEvent.OutcomeEnum.fromValue(e.outcome()))
                .recipients(e.recipients() == null || e.recipients().isEmpty() ? null : e.recipients())
                .reasonCode(e.reasonCode() == null ? null : ErrorCode.fromValue(e.reasonCode()));
    }

    @Override
    public ResponseEntity<ContextSearchResponse> searchContext(ContextSearchRequest request) {
        Identity identity = Identity.of(request.getRequestInfo(), request.getCriteria().getTenantId());
        String contextId = request.getCriteria().getContextId();
        List<ResolvedContext> contexts = new ArrayList<>();
        if (contextId != null) {
            contexts.add(context(resolver.resolve(identity, contextId)));
        } else {
            for (String assigned : resolver.contexts(identity)) {
                try {
                    contexts.add(context(resolver.resolve(identity, assigned)));
                } catch (ReportException e) {
                    if (e.code() != ErrorCode.SCOPE_DENIED) {
                        throw e;
                    }
                }
            }
        }
        int from = Math.min(request.getOffset() == null ? 0 : request.getOffset(), contexts.size());
        int to = Math.min(from + (request.getLimit() == null ? 20 : request.getLimit()), contexts.size());
        RequestInfo info = request.getRequestInfo();
        ResponseInfo responseInfo = new ResponseInfo(ResponseInfo.StatusEnum.SUCCESSFUL)
                .apiId(info.getApiId()).ver(info.getVer()).msgId(info.getMsgId())
                .resMsgId(UUID.randomUUID().toString()).ts(System.currentTimeMillis());
        return ResponseEntity.ok(new ContextSearchResponse(responseInfo, contexts.subList(from, to), contexts.size()));
    }

    private ResolvedContext context(ResolvedScope scope) {
        RoleAccess role = scope.role();
        Defaults defaults = config.settings().defaults();
        Limits limits = config.limits();
        List<ResolvedContextLimitsRowLimitsInner> rowLimits = new ArrayList<>();
        if (defaults.output().rowLimits() != null) {
            defaults.output().rowLimits().forEach((format, limit) -> known(List.of(format), ReportFormat::fromValue)
                    .forEach(known -> rowLimits.add(new ResolvedContextLimitsRowLimitsInner(known, limit.rows(),
                            ResolvedContextLimitsRowLimitsInner.PerEnum.fromValue(limit.per().name().toLowerCase())))));
        }
        return new ResolvedContext(scope.tenantId(), scope.contextId(), scope.scopeKey(),
                new ResolvedContextRole(role.role(), role.scopeLevel(), role.personalData(),
                        ResolvedContextRole.HistoryVisibilityEnum.fromValue(role.historyVisibility().name())),
                scope.codes().stream().map(code -> new ResolvedContextBoundaryRootsInner(code, scope.boundaryType())).toList(),
                role.features(),
                new ResolvedContextLimits(Math.toIntExact(limits.warnRows()), rowLimits, limits.previewSampleRows(),
                        notificationPollSeconds)
                        .hardMaxRows(limits.hardMaxRows() == null ? null : Math.toIntExact(limits.hardMaxRows())))
                .campaignType(scope.campaign() == null ? null : scope.campaign().type())
                .campaignStartDate(scope.campaign() == null ? null : scope.campaign().startDate())
                .campaignEndDate(scope.campaign() == null ? null : scope.campaign().endDate())
                .templates(config.templatesFor(role.role()).stream().map(Template::code).toList())
                .formats(known(defaults.output().formats(), ReportFormat::fromValue))
                .channels(known(defaults.delivery().channels(), Channel::fromValue))
                .scheduleTypes(known(defaults.schedule().types(), ScheduleType::fromValue));
    }

    private static <E> List<E> known(List<String> codes, Function<String, E> fromValue) {
        List<E> known = new ArrayList<>();
        for (String code : codes == null ? List.<String>of() : codes) {
            try {
                known.add(fromValue.apply(code));
            } catch (IllegalArgumentException e) {
                continue;
            }
        }
        return known;
    }
}
