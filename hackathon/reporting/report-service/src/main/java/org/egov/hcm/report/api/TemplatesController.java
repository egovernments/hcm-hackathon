package org.egov.hcm.report.api;

import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import org.egov.hcm.report.core.config.TemplateCatalog;
import org.egov.hcm.report.core.config.TemplateCatalog.Filter;
import org.egov.hcm.report.core.config.TemplateCatalog.FilterRef;
import org.egov.hcm.report.core.config.TemplateCatalog.FilterType;
import org.egov.hcm.report.core.config.TemplateCatalog.SheetColumn;
import org.egov.hcm.report.core.scope.Identity;
import org.egov.hcm.report.core.template.TemplateService;
import org.egov.hcm.report.core.template.TemplateService.Found;
import org.egov.hcm.report.model.Channel;
import org.egov.hcm.report.model.FilterRule;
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
import org.egov.hcm.report.store.Page;
import org.egov.hcm.report.port.ConfigPort;
import org.egov.hcm.report.store.TemplateRepository;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.json.JsonMapper;

@RestController
public class TemplatesController implements TemplatesApi {

    private final TemplateService templates;
    private final JsonMapper json;
    private final ConfigPort config;

    public TemplatesController(TemplateService templates, JsonMapper json, ConfigPort config) {
        this.config = config;
        this.templates = templates;
        this.json = json;
    }

    @Override
    public ResponseEntity<TemplateResponse> createTemplate(TemplateCreateRequest request) {
        Identity identity = Identity.of(request.getRequestInfo(), request.getTemplate().getSpec().getTenantId());
        return ResponseEntity.ok(new TemplateResponse(Responses.ok(request.getRequestInfo()),
                detail(templates.create(identity, request), identity.tenantId())));
    }

    @Override
    public ResponseEntity<TemplateSearchResponse> searchTemplates(TemplateSearchRequest request) {
        TemplateSearchRequestCriteria criteria = request.getCriteria();
        Identity identity = Identity.of(request.getRequestInfo(), criteria.getTenantId());
        Page<Found> page = templates.search(identity, criteria, request.getLimit() == null ? 20 : request.getLimit(),
                request.getOffset() == null ? 0 : request.getOffset());
        return ResponseEntity.ok(new TemplateSearchResponse(Responses.ok(request.getRequestInfo()),
                page.items().stream().map(found -> summary(found, identity.tenantId())).toList(), Math.toIntExact(page.totalCount())));
    }

    @Override
    public ResponseEntity<TemplateResponse> getTemplate(TemplateGetRequest request) {
        Identity identity = Identity.of(request.getRequestInfo(), request.getTenantId());
        return ResponseEntity.ok(new TemplateResponse(Responses.ok(request.getRequestInfo()),
                detail(templates.get(identity, request.getCode(), request.getVersion()), identity.tenantId())));
    }

    private Template summary(Found found, String tenantId) {
        TemplateCatalog.Template base = found.base();
        TemplateRepository.Template saved = found.saved();
        if (saved == null) {
            return new Template(base.code(), TemplateService.SYSTEM_VERSION, tenantId, TemplateVisibility.SYSTEM, base.dataset(), base.enabled())
                    ._extends(base.base()).titleCode(base.titleCode()).descriptionCode(base.descriptionCode()).tagCodes(base.tagCodes())
                    .filterRules(rules(base));
        }
        return new Template(saved.code(), saved.version(), tenantId, TemplateVisibility.fromValue(saved.visibility()),
                saved.dataset(), base.enabled())._extends(base.code()).name(saved.name()).tagCodes(base.tagCodes()).owner(saved.owner())
                .filterRules(rules(base));
    }

    private List<FilterRule> rules(TemplateCatalog.Template base) {
        return base.filters().stream().map(ref -> {
            Filter filter = config.filter(ref.key()).orElseThrow();
            return new FilterRule(ref.key(), Boolean.TRUE.equals(ref.required() != null ? ref.required() : filter.required()))
                    .mustCoverAll(ref.mustCoverAll())._default(ref.defaultValue() != null ? ref.defaultValue() : filter.defaultValue())
                    .role(ref.role()).boundaryType(ref.boundaryType()).minBoundaryType(ref.minBoundaryType());
        }).filter(rule -> config.filter(rule.getKey()).orElseThrow().type() != FilterType.CAMPAIGN && !rule.equals(new FilterRule(rule.getKey(), false)))
                .toList();
    }

    private Template detail(Found found, String tenantId) {
        TemplateCatalog.Template base = found.base();
        TemplateRepository.Template saved = found.saved();
        if (saved == null) {
            return resolved(summary(found, tenantId), base, Map.of())
                    .explainCode(base.logic() == null ? null : base.logic().explainCode());
        }
        ReportSpec spec = json.treeToValue(saved.spec(), ReportSpec.class);
        Map<String, List<String>> chosen = spec.getSheets() == null ? Map.of() : spec.getSheets().stream()
                .filter(sheet -> sheet.getColumns() != null)
                .collect(Collectors.toMap(SheetSpec::getKey, sheet -> List.copyOf(sheet.getColumns())));
        return resolved(summary(found, tenantId), base, chosen).scopeKey(saved.scopeKey()).spec(spec)
                .createdAt(saved.createdAt().atOffset(ZoneOffset.UTC));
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
}
