package org.egov.hcm.report.core.template;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;
import org.egov.hcm.report.core.Idempotency;
import org.egov.hcm.report.core.audit.Audit;
import org.egov.hcm.report.core.config.TemplateCatalog;
import org.egov.hcm.report.core.scope.Identity;
import org.egov.hcm.report.core.scope.ResolvedScope;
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
import org.egov.hcm.report.port.ConfigPort;
import org.egov.hcm.report.store.TemplateRepository;
import org.egov.hcm.report.store.TemplateRepository.Inserted;
import org.egov.hcm.report.store.TemplateRepository.NewTemplate;
import org.springframework.stereotype.Service;
import tools.jackson.databind.json.JsonMapper;

@Service
public class TemplateService {

    private static final Pattern UNPRINTABLE = Pattern.compile("[\\p{Cc}\\p{Cs}]");

    public record Found(TemplateCatalog.Template base, TemplateRepository.Template saved) {
    }

    private final ScopeService scopes;
    private final SpecResolver specs;
    private final ConfigPort config;
    private final TemplateRepository templates;
    private final Idempotency idempotency;
    private final Audit audit;
    private final JsonMapper json;

    public TemplateService(ScopeService scopes, SpecResolver specs, ConfigPort config, TemplateRepository templates,
            Idempotency idempotency, Audit audit, JsonMapper json) {
        this.scopes = scopes;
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
}
