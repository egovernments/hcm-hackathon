package org.egov.hcm.report.core.template;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.regex.Pattern;
import org.egov.hcm.report.core.Idempotency;
import org.egov.hcm.report.core.audit.Audit;
import org.egov.hcm.report.core.config.TemplateCatalog;
import org.egov.hcm.report.core.scope.Identity;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.core.scope.ScopeResolver;
import org.egov.hcm.report.core.scope.ScopeService;
import org.egov.hcm.report.core.spec.ResolvedSpec;
import org.egov.hcm.report.core.spec.SpecResolver;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.AuditAction;
import org.egov.hcm.report.model.AuditEvent.ObjectTypeEnum;
import org.egov.hcm.report.model.AuditEvent.OutcomeEnum;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.model.Feature;
import org.egov.hcm.report.model.ReportSpec;
import org.egov.hcm.report.model.TemplateCreateRequest;
import org.egov.hcm.report.model.TemplateCreateRequestTemplate;
import org.egov.hcm.report.model.TemplateCreateRequestTemplate.VisibilityEnum;
import org.egov.hcm.report.model.TemplateSearchRequestCriteria;
import org.egov.hcm.report.model.TemplateVisibility;
import org.egov.hcm.report.port.ConfigPort;
import org.egov.hcm.report.store.Page;
import org.egov.hcm.report.store.TemplateRepository;
import org.egov.hcm.report.store.TemplateRepository.Area;
import org.egov.hcm.report.store.TemplateRepository.Inserted;
import org.egov.hcm.report.store.TemplateRepository.NewTemplate;
import org.egov.hcm.report.store.TemplateRepository.Query;
import org.springframework.stereotype.Service;
import tools.jackson.databind.json.JsonMapper;

@Service
public class TemplateService {

    private static final Pattern UNPRINTABLE = Pattern.compile("[\\p{Cc}\\p{Cs}]");

    public record Found(TemplateCatalog.Template base, TemplateRepository.Template saved) {
    }

    public static final int SYSTEM_VERSION = 1;

    private final ScopeService scopes;
    private final ScopeResolver resolver;
    private final SpecResolver specs;
    private final ConfigPort config;
    private final TemplateRepository templates;
    private final Idempotency idempotency;
    private final Audit audit;
    private final JsonMapper json;

    public TemplateService(ScopeService scopes, ScopeResolver resolver, SpecResolver specs, ConfigPort config,
            TemplateRepository templates, Idempotency idempotency, Audit audit, JsonMapper json) {
        this.scopes = scopes;
        this.resolver = resolver;
        this.specs = specs;
        this.config = config;
        this.templates = templates;
        this.idempotency = idempotency;
        this.audit = audit;
        this.json = json;
    }

    public Found create(Identity identity, TemplateCreateRequest request) {
        TemplateCreateRequestTemplate input = request.getTemplate();
        if (input.getName().isBlank() || UNPRINTABLE.matcher(input.getName()).find()) {
            throw new ReportException(ErrorCode.INVALID_REQUEST, "The request is not valid.",
                    "The name must be readable text on one line.", Map.of("field", "template.name"));
        }
        ReportSpec spec = json.convertValue(input.getSpec(), ReportSpec.class);
        ResolvedScope scope = scopes.resolve(identity, spec.getContextId(), spec.getBoundaryCodes(), ObjectTypeEnum.TEMPLATE, null);
        if (input.getVisibility() == VisibilityEnum.TEAM && !scope.role().features().contains(Feature.SHARE)) {
            throw new ReportException(ErrorCode.FEATURE_NOT_ALLOWED, "Your role cannot use this feature.",
                    "Sharing a template with your team is not enabled for your role.", Map.of("feature", Feature.SHARE.getValue()));
        }
        if (spec.getSpecRef() == null && spec.getTemplateCode() == null) {
            throw ReportException.invalidSpec("A saved template needs the templateCode of a system template.",
                    Map.of("field", "templateCode"));
        }
        ResolvedSpec resolved = specs.resolve(spec, scope);
        TemplateCatalog.Template base = config.template(resolved.templateCode()).orElseThrow();
        if (spec.getFormat() != null && !base.output().formats().contains(spec.getFormat().getValue())) {
            throw ReportException.invalidSpec("The report is not offered in this format.", Map.of("field", "format"));
        }
        Inserted inserted = templates.insertOrGetExisting(new NewTemplate("UT-" + UUID.randomUUID(), scope.tenantId(),
                scope.contextId(), UUID.fromString(identity.uuid()), input.getVisibility().getValue(), List.of(scope.role().role()),
                scope.scopeKey(), base.code(), resolved.datasetKey(), input.getName(), json.valueToTree(spec),
                request.getIdempotencyKey(), idempotency.hash(input.getName(), input.getVisibility(), input.getSpec()), Instant.now()));
        TemplateRepository.Template saved = inserted.template();
        if (!inserted.sameBody()) {
            throw Idempotency.conflict(saved.idempotencyKey());
        }
        if (inserted.created()) {
            audit.record(scope, AuditAction.TEMPLATE_CREATED, ObjectTypeEnum.TEMPLATE, saved.code(), OutcomeEnum.SUCCESS, null,
                    List.of(), Map.of("visibility", saved.visibility(), "templateCode", base.code()));
        }
        return new Found(base, saved);
    }

    public Page<Found> search(Identity identity, TemplateSearchRequestCriteria criteria, int limit, int offset) {
        List<ResolvedScope> areas = criteria.getContextId() != null
                ? List.of(resolver.resolve(identity, criteria.getContextId())) : everywhere(identity);
        List<TemplateCatalog.Template> tagged = config.templates().stream()
                .filter(t -> blank(criteria.getTagCodes()) || !Collections.disjoint(criteria.getTagCodes(), t.tagCodes()))
                .toList();
        List<Found> system = tagged.stream()
                .filter(t -> areas.stream().anyMatch(scope -> mayRun(t, scope)))
                .filter(t -> blank(criteria.getVisibility()) || criteria.getVisibility().contains(TemplateVisibility.SYSTEM))
                .filter(t -> blank(criteria.getCodes()) || criteria.getCodes().contains(t.code()))
                .filter(t -> criteria.getDataset() == null || criteria.getDataset().equals(t.dataset()))
                .map(t -> new Found(t, null))
                .toList();
        int from = Math.min(offset, system.size());
        int to = Math.min(from + limit, system.size());
        Page<TemplateRepository.Template> saved = templates.search(new Query(identity.tenantId(), UUID.fromString(identity.uuid()),
                areas.stream().map(scope -> new Area(scope.contextId(), scope.scopeKey(),
                        tagged.stream().filter(t -> mayRun(t, scope)).map(TemplateCatalog.Template::code).toList())).toList(),
                criteria.getCodes(),
                criteria.getVisibility() == null ? null : criteria.getVisibility().stream().map(TemplateVisibility::getValue).toList(),
                criteria.getDataset(), limit - (to - from), offset - from));
        List<Found> items = new ArrayList<>(system.subList(from, to));
        saved.items().forEach(t -> items.add(new Found(config.template(t.baseTemplateCode()).orElseThrow(), t)));
        return new Page<>(items, system.size() + saved.totalCount());
    }

    public Found get(Identity identity, String code, Integer version) {
        Optional<TemplateCatalog.Template> system = config.template(code);
        Optional<Found> found = system.isPresent()
                ? system.filter(t -> everywhere(identity).stream().anyMatch(scope -> mayRun(t, scope))).map(t -> new Found(t, null))
                : templates.findByCode(identity.tenantId(), code).flatMap(t -> visible(identity, t));
        return found.filter(f -> version == null || version == (f.saved() == null ? SYSTEM_VERSION : f.saved().version()))
                .orElseThrow(() -> new ReportException(ErrorCode.NOT_FOUND, "Not found.",
                        "No template with this code is available to you.", Map.of()));
    }

    private Optional<Found> visible(Identity identity, TemplateRepository.Template saved) {
        return scope(identity, saved.contextId())
                .filter(scope -> saved.visibleTo(UUID.fromString(identity.uuid()), scope.scopeKey()))
                .flatMap(scope -> config.template(saved.baseTemplateCode()).filter(base -> mayRun(base, scope)))
                .map(base -> new Found(base, saved));
    }

    private List<ResolvedScope> everywhere(Identity identity) {
        return resolver.contexts(identity).stream().flatMap(id -> scope(identity, id).stream()).toList();
    }

    private Optional<ResolvedScope> scope(Identity identity, String contextId) {
        try {
            return Optional.of(resolver.resolve(identity, contextId));
        } catch (ReportException e) {
            if (e.code() == ErrorCode.SCOPE_DENIED) {
                return Optional.empty();
            }
            throw e;
        }
    }

    private static boolean mayRun(TemplateCatalog.Template template, ResolvedScope scope) {
        return scope.role().permits(template) && SpecResolver.atLevel(template, scope) && SpecResolver.forCampaign(template, scope);
    }

    private static boolean blank(List<?> filter) {
        return filter == null || filter.isEmpty();
    }
}
