package org.egov.hcm.report.api;

import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import org.egov.hcm.report.adapter.projecttree.BoundaryChildren;
import org.egov.hcm.report.core.config.Limits;
import org.egov.hcm.report.core.config.RoleAccess;
import org.egov.hcm.report.core.config.TemplateCatalog;
import org.egov.hcm.report.core.config.TemplateCatalog.Column;
import org.egov.hcm.report.core.config.TemplateCatalog.ColumnSource;
import org.egov.hcm.report.core.config.TemplateCatalog.Defaults;
import org.egov.hcm.report.core.config.TemplateCatalog.Filter;
import org.egov.hcm.report.core.config.TemplateCatalog.FilterRef;
import org.egov.hcm.report.core.config.TemplateCatalog.PersonalData;
import org.egov.hcm.report.core.config.TemplateCatalog.Template;
import org.egov.hcm.report.core.scope.Identity;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.core.scope.ScopeResolver;
import org.egov.hcm.report.core.scope.ScopeService;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.AuditAction;
import org.egov.hcm.report.model.AuditEvent;
import org.egov.hcm.report.model.AuditEvent.ObjectTypeEnum;
import org.egov.hcm.report.model.AuditSearchRequest;
import org.egov.hcm.report.model.AuditSearchRequestCriteria;
import org.egov.hcm.report.model.AuditSearchResponse;
import org.egov.hcm.report.model.UsageRow;
import org.egov.hcm.report.model.UsageSearchRequest;
import org.egov.hcm.report.model.UsageSearchRequestCriteria;
import org.egov.hcm.report.model.UsageSearchResponse;
import org.egov.hcm.report.model.Boundary;
import org.egov.hcm.report.model.BoundarySearchRequest;
import org.egov.hcm.report.model.BoundarySearchRequestCriteria;
import org.egov.hcm.report.model.BoundarySearchResponse;
import org.egov.hcm.report.model.Channel;
import org.egov.hcm.report.model.ContextSearchRequest;
import org.egov.hcm.report.model.ColumnType;
import org.egov.hcm.report.model.ContextSearchResponse;
import org.egov.hcm.report.model.Dataset;
import org.egov.hcm.report.model.DatasetColumn;
import org.egov.hcm.report.model.DatasetColumnPersonalDataWhen;
import org.egov.hcm.report.model.DatasetFilter;
import org.egov.hcm.report.model.DatasetSearchRequest;
import org.egov.hcm.report.model.DatasetSearchResponse;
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
import org.egov.hcm.report.port.LocalizationPort;
import org.egov.hcm.report.store.AuditRepository;
import org.egov.hcm.report.store.LlmCallRepository;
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
    private final ScopeService scopes;
    private final BoundaryChildren children;
    private final LocalizationPort labels;
    private final LlmCallRepository usage;

    public MetaController(ScopeResolver resolver, ConfigPort config,
            @Value("${report.notifications.poll-seconds}") int notificationPollSeconds, AuditRepository audit,
            ScopeService scopes, BoundaryChildren children, LocalizationPort labels, LlmCallRepository usage) {
        this.resolver = resolver;
        this.config = config;
        this.notificationPollSeconds = notificationPollSeconds;
        this.audit = audit;
        this.scopes = scopes;
        this.children = children;
        this.labels = labels;
        this.usage = usage;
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
    public ResponseEntity<UsageSearchResponse> searchUsage(UsageSearchRequest request) {
        UsageSearchRequestCriteria criteria = request.getCriteria();
        ResolvedScope scope = resolver.resolve(Identity.of(request.getRequestInfo(), criteria.getTenantId()), criteria.getContextId());
        if (!scope.role().features().contains(Feature.AUDIT)) {
            throw new ReportException(ErrorCode.FEATURE_NOT_ALLOWED, "Your role cannot use this feature.",
                    "AI usage is not visible to your role.", Map.of("feature", Feature.AUDIT.getValue()));
        }
        Page<LlmCallRepository.Total> page = usage.search(new LlmCallRepository.Query(scope.tenantId(), scope.contextId(), scope.scopeKey(),
                criteria.getGroupBy().getValue(), criteria.getUserUuid(),
                criteria.getFrom() == null ? null : criteria.getFrom().toInstant(),
                criteria.getTo() == null ? null : criteria.getTo().toInstant(),
                request.getLimit() == null ? 20 : request.getLimit(), request.getOffset() == null ? 0 : request.getOffset()));
        RequestInfo info = request.getRequestInfo();
        ResponseInfo responseInfo = new ResponseInfo(ResponseInfo.StatusEnum.SUCCESSFUL)
                .apiId(info.getApiId()).ver(info.getVer()).msgId(info.getMsgId())
                .resMsgId(UUID.randomUUID().toString()).ts(System.currentTimeMillis());
        return ResponseEntity.ok(new UsageSearchResponse(responseInfo, page.items().stream().map(t -> new UsageRow(t.key(), t.calls(),
                t.inputTokens(), t.outputTokens(), t.cacheReadTokens(), t.cacheWriteTokens(), t.costMicroUsd() / 1_000_000d,
                t.fallbackCalls(), t.failedCalls(), t.refusedCalls())).toList(), Math.toIntExact(page.totalCount())));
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

    @Override
    public ResponseEntity<BoundarySearchResponse> searchBoundaries(BoundarySearchRequest request) {
        BoundarySearchRequestCriteria criteria = request.getCriteria();
        String parent = criteria.getParentCode();
        ResolvedScope scope = scopes.resolve(Identity.of(request.getRequestInfo(), criteria.getTenantId()),
                criteria.getContextId(), parent == null ? List.of() : List.of(parent), ObjectTypeEnum.REPORT_RUN, null);
        List<String> codes = parent == null ? scope.codes().stream().sorted().toList() : children.of(scope);
        List<String> types = config.boundaryTypes();
        int level = parent == null ? scope.level() : scope.level() + 1;
        String type = level <= types.size() ? types.get(level - 1) : "";
        int from = Math.min(request.getOffset() == null ? 0 : request.getOffset(), codes.size());
        int to = Math.min(from + (request.getLimit() == null ? 20 : request.getLimit()), codes.size());
        Map<String, String> texts = labels.labels(scope.tenantId(), criteria.getLocale(), codes.subList(from, to));
        RequestInfo info = request.getRequestInfo();
        ResponseInfo responseInfo = new ResponseInfo(ResponseInfo.StatusEnum.SUCCESSFUL)
                .apiId(info.getApiId()).ver(info.getVer()).msgId(info.getMsgId())
                .resMsgId(UUID.randomUUID().toString()).ts(System.currentTimeMillis());
        return ResponseEntity.ok(new BoundarySearchResponse(responseInfo,
                codes.subList(from, to).stream().map(code -> new Boundary(code, type, texts.get(code))).toList(), codes.size()));
    }

    @Override
    public ResponseEntity<DatasetSearchResponse> searchDatasets(DatasetSearchRequest request) {
        Identity identity = Identity.of(request.getRequestInfo(), request.getCriteria().getTenantId());
        List<RoleAccess> roles = config.roles(identity.roles());
        boolean personalAllowed = !roles.isEmpty() && roles.stream().allMatch(role -> Boolean.TRUE.equals(role.personalData()))
                && resolver.contexts(identity).stream()
                        .allMatch(id -> resolver.resolve(identity, id).role().personalData());
        Map<String, List<Template>> byDataset = new LinkedHashMap<>();
        roles.stream().flatMap(role -> config.templatesFor(role.role()).stream()).distinct()
                .forEach(t -> byDataset.computeIfAbsent(t.dataset(), key -> new ArrayList<>()).add(t));
        List<String> codes = request.getCriteria().getCodes();
        List<Dataset> datasets = byDataset.entrySet().stream()
                .filter(entry -> codes == null || codes.isEmpty() || codes.contains(entry.getKey()))
                .map(entry -> dataset(entry.getKey(), entry.getValue(), personalAllowed))
                .toList();
        int from = Math.min(request.getOffset() == null ? 0 : request.getOffset(), datasets.size());
        int to = Math.min(from + (request.getLimit() == null ? 20 : request.getLimit()), datasets.size());
        RequestInfo info = request.getRequestInfo();
        ResponseInfo responseInfo = new ResponseInfo(ResponseInfo.StatusEnum.SUCCESSFUL)
                .apiId(info.getApiId()).ver(info.getVer()).msgId(info.getMsgId())
                .resMsgId(UUID.randomUUID().toString()).ts(System.currentTimeMillis());
        return ResponseEntity.ok(new DatasetSearchResponse(responseInfo, datasets.subList(from, to), datasets.size()));
    }

    private Dataset dataset(String code, List<Template> templates, boolean personalAllowed) {
        TemplateCatalog.Dataset dataset = config.dataset(code).orElseThrow();
        Set<String> shown = new LinkedHashSet<>();
        templates.forEach(t -> t.sheets().forEach(sheet -> sheet.columns().forEach(column -> shown.add(column.key()))));
        Set<String> order = new LinkedHashSet<>(dataset.boundaryColumns().keySet());
        order.addAll(dataset.columns().keySet());
        order.retainAll(shown);
        order.addAll(shown);
        List<DatasetColumn> columns = order.stream().map(key -> column(key, dataset, personalAllowed)).toList();
        Map<String, FilterRef> refs = new LinkedHashMap<>();
        templates.forEach(t -> t.filters().forEach(ref -> refs.putIfAbsent(ref.key(), ref)));
        List<DatasetFilter> filters = refs.values().stream().map(ref -> {
            Filter filter = config.filter(ref.key()).orElseThrow();
            return new DatasetFilter(ref.key(), filter.labelCode(), filter.type().name().toLowerCase())
                    .required(ref.required() != null ? ref.required() : filter.required())
                    .multiple(ref.multiple() != null ? ref.multiple() : filter.multiple())
                    .valueSet(filter.valueSet());
        }).toList();
        return new Dataset(code, dataset.labelCode(), dataset.available(), columns, filters);
    }

    private DatasetColumn column(String key, TemplateCatalog.Dataset dataset, boolean personalAllowed) {
        Column column = config.column(key).orElseThrow();
        ColumnSource source = dataset.columns().get(key);
        boolean lookup = source != null && source.lookup() != null;
        PersonalData rule = column.personalData();
        boolean conditional = !lookup && rule != null && rule.when() != null;
        boolean personal = lookup || conditional || rule != null && rule.always();
        ColumnType type = column.type() == TemplateCatalog.ColumnType.LIST ? ColumnType.STRING
                : ColumnType.fromValue(column.type().name().toLowerCase());
        return new DatasetColumn(key, column.labelCode(), type, personal, personal && !personalAllowed)
                .personalDataWhen(conditional ? new DatasetColumnPersonalDataWhen(rule.when(), rule.is()) : null)
                .repeatPer(column.repeat() == null ? null : column.repeat().per().name().toLowerCase());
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
                new ResolvedContextRole(role.role(), scope.boundaryType(), role.personalData(),
                        ResolvedContextRole.HistoryVisibilityEnum.fromValue(role.historyVisibility().name())),
                scope.codes().stream().map(code -> new ResolvedContextBoundaryRootsInner(code, scope.boundaryType())).toList(),
                role.features(),
                new ResolvedContextLimits(Math.toIntExact(limits.warnRows()), rowLimits, limits.previewSampleRows(),
                        notificationPollSeconds)
                        .hardMaxRows(limits.hardMaxRows() == null ? null : Math.toIntExact(limits.hardMaxRows())))
                .campaignName(scope.campaign() == null ? null : scope.campaign().name())
                .campaignNumber(scope.campaign() == null ? null : scope.campaign().number())
                .campaignType(scope.campaign() == null ? null : scope.campaign().type())
                .campaignStartDate(scope.campaign() == null ? null : scope.campaign().startDate())
                .campaignEndDate(scope.campaign() == null ? null : scope.campaign().endDate())
                .templates(config.templatesFor(role.role()).stream().map(Template::code).toList())
                .formats(known(defaults.output().formats(), ReportFormat::fromValue))
                .channels(known(defaults.delivery().channels(), Channel::fromValue))
                .scheduleTypes(known(defaults.schedule().types(), ScheduleType::fromValue));
    }

    static <E> List<E> known(List<String> codes, Function<String, E> fromValue) {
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
