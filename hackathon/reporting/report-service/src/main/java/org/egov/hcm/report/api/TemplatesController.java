package org.egov.hcm.report.api;

import java.time.ZoneOffset;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.egov.hcm.report.core.config.TemplateCatalog;
import org.egov.hcm.report.core.config.TemplateCatalog.FilterRef;
import org.egov.hcm.report.core.config.TemplateCatalog.SheetColumn;
import org.egov.hcm.report.core.scope.Identity;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.core.scope.ScopeResolver;
import org.egov.hcm.report.core.spec.SpecResolver;
import org.egov.hcm.report.core.template.TemplateService;
import org.egov.hcm.report.core.template.TemplateService.Found;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.Channel;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.model.ReportFormat;
import org.egov.hcm.report.model.ReportSpec;
import org.egov.hcm.report.model.ScheduleType;
import org.egov.hcm.report.model.SheetSpec;
import org.egov.hcm.report.model.Template;
import org.egov.hcm.report.model.TemplateCreateRequest;
import org.egov.hcm.report.model.TemplateGetRequest;
import org.egov.hcm.report.model.TemplateResponse;
import org.egov.hcm.report.model.TemplateSearchRequest;
import org.egov.hcm.report.model.TemplateSearchRequestCriteria;
import org.egov.hcm.report.model.TemplateSearchResponse;
import org.egov.hcm.report.model.TemplateSheet;
import org.egov.hcm.report.model.TemplateVisibility;
import org.egov.hcm.report.port.ConfigPort;
import org.egov.hcm.report.store.TemplateRepository;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.json.JsonMapper;

@RestController
public class TemplatesController implements TemplatesApi {

    private static final int SYSTEM_VERSION = 1;

    private final ScopeResolver resolver;
    private final ConfigPort config;

    private final TemplateService templates;
    private final JsonMapper json;

    public TemplatesController(ScopeResolver resolver, ConfigPort config, TemplateService templates, JsonMapper json) {
        this.resolver = resolver;
        this.config = config;
        this.templates = templates;
        this.json = json;
    }

    @Override
    public ResponseEntity<TemplateResponse> createTemplate(TemplateCreateRequest request) {
        Identity identity = Identity.of(request.getRequestInfo(), request.getTemplate().getSpec().getTenantId());
        return ResponseEntity.ok(new TemplateResponse(Responses.ok(request.getRequestInfo()),
                detail(templates.create(identity, request))));
    }

    @Override
    public ResponseEntity<TemplateSearchResponse> searchTemplates(TemplateSearchRequest request) {
        TemplateSearchRequestCriteria criteria = request.getCriteria();
        Identity identity = Identity.of(request.getRequestInfo(), criteria.getTenantId());
        List<Template> found = allowed(identity, criteria.getContextId())
                .filter(t -> blank(criteria.getVisibility()) || criteria.getVisibility().contains(TemplateVisibility.SYSTEM))
                .filter(t -> blank(criteria.getCodes()) || criteria.getCodes().contains(t.code()))
                .filter(t -> criteria.getDataset() == null || criteria.getDataset().equals(t.dataset()))
                .filter(t -> blank(criteria.getTagCodes()) || !Collections.disjoint(criteria.getTagCodes(), t.tagCodes()))
                .map(t -> summary(t, identity.tenantId()))
                .toList();
        int from = Math.min(request.getOffset() == null ? 0 : request.getOffset(), found.size());
        int to = Math.min(from + (request.getLimit() == null ? 20 : request.getLimit()), found.size());
        return ResponseEntity.ok(new TemplateSearchResponse(Responses.ok(request.getRequestInfo()),
                found.subList(from, to), found.size()));
    }

    @Override
    public ResponseEntity<TemplateResponse> getTemplate(TemplateGetRequest request) {
        Identity identity = Identity.of(request.getRequestInfo(), request.getTenantId());
        TemplateCatalog.Template template = allowed(identity, null)
                .filter(t -> t.code().equals(request.getCode()))
                .filter(t -> request.getVersion() == null || request.getVersion() == SYSTEM_VERSION)
                .findFirst()
                .orElseThrow(() -> new ReportException(ErrorCode.NOT_FOUND, "Not found.",
                        "No template with this code is available to you.", Map.of()));
        return ResponseEntity.ok(new TemplateResponse(Responses.ok(request.getRequestInfo()),
                detail(template, identity.tenantId())));
    }

    private Stream<TemplateCatalog.Template> allowed(Identity identity, String contextId) {
        List<ResolvedScope> scopes = contextId != null ? List.of(resolver.resolve(identity, contextId))
                : resolver.contexts(identity).stream().flatMap(id -> scope(identity, id)).toList();
        return config.templates().stream().filter(t -> scopes.stream().anyMatch(scope -> scope.role().permits(t)
                && SpecResolver.atLevel(t, scope) && SpecResolver.forCampaign(t, scope)));
    }

    private Stream<ResolvedScope> scope(Identity identity, String contextId) {
        try {
            return Stream.of(resolver.resolve(identity, contextId));
        } catch (ReportException e) {
            if (e.code() == ErrorCode.SCOPE_DENIED) {
                return Stream.empty();
            }
            throw e;
        }
    }

    private static Template summary(TemplateCatalog.Template t, String tenantId) {
        return new Template(t.code(), SYSTEM_VERSION, tenantId, TemplateVisibility.SYSTEM, t.dataset(), t.enabled())
                ._extends(t.base()).titleCode(t.titleCode()).descriptionCode(t.descriptionCode()).tagCodes(t.tagCodes());
    }

    private static Template detail(TemplateCatalog.Template t, String tenantId) {
        return resolved(summary(t, tenantId), t, Map.of())
                .explainCode(t.logic() == null ? null : t.logic().explainCode());
    }

    private static Template summary(Found found) {
        TemplateRepository.Template t = found.saved();
        return new Template(t.code(), t.version(), t.tenantId(), TemplateVisibility.fromValue(t.visibility()), t.dataset(),
                found.base().enabled())._extends(t.baseTemplateCode()).name(t.name()).tagCodes(found.base().tagCodes()).owner(t.owner());
    }

    private Template detail(Found found) {
        ReportSpec spec = json.treeToValue(found.saved().spec(), ReportSpec.class);
        Map<String, List<String>> chosen = spec.getSheets() == null ? Map.of() : spec.getSheets().stream()
                .filter(sheet -> sheet.getColumns() != null)
                .collect(Collectors.toMap(SheetSpec::getKey, sheet -> List.copyOf(sheet.getColumns())));
        return resolved(summary(found), found.base(), chosen).scopeKey(found.saved().scopeKey()).spec(spec)
                .createdAt(found.saved().createdAt().atOffset(ZoneOffset.UTC));
    }

    private static Template resolved(Template template, TemplateCatalog.Template base, Map<String, List<String>> chosen) {
        return template
                .filters(base.filters().stream().map(FilterRef::key).toList())
                .sheets(base.sheets().stream().map(sheet -> new TemplateSheet(sheet.key(),
                        chosen.getOrDefault(sheet.key(), sheet.columns().stream()
                                .filter(c -> !Boolean.FALSE.equals(c.visible())).map(SheetColumn::key).toList()))
                        .nameCode(sheet.nameCode())
                        .layout(TemplateSheet.LayoutEnum.fromValue(sheet.layout().name().toLowerCase()))).toList())
                .formats(MetaController.known(base.output().formats(), ReportFormat::fromValue))
                .scheduleTypes(MetaController.known(base.schedule().types(), ScheduleType::fromValue))
                .channels(MetaController.known(base.delivery().channels(), Channel::fromValue));
    }

    private static boolean blank(List<?> filter) {
        return filter == null || filter.isEmpty();
    }
}
