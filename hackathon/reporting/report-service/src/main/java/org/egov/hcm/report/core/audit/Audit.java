package org.egov.hcm.report.core.audit;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.error.ApiExceptionHandler;
import org.egov.hcm.report.model.AuditAction;
import org.egov.hcm.report.model.AuditEvent.ObjectTypeEnum;
import org.egov.hcm.report.model.AuditEvent.OutcomeEnum;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.store.AuditRepository;
import org.egov.hcm.report.store.AuditRepository.NewEvent;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.json.JsonMapper;

@Component
public class Audit {

    private final AuditRepository repository;
    private final JsonMapper json;

    public Audit(AuditRepository repository, JsonMapper json) {
        this.repository = repository;
        this.json = json;
    }

    // Own transaction: a refusal row must survive the rollback of the request that raised the refusal.
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public UUID record(ResolvedScope scope, AuditAction action, ObjectTypeEnum objectType, String objectId,
            OutcomeEnum outcome, ErrorCode reason, List<UUID> recipients, Map<String, ?> detail) {
        return repository.append(new NewEvent(Instant.now(), scope.tenantId(), scope.contextId(),
                UUID.fromString(scope.userUuid()), scope.role().role(), action.getValue(),
                objectType.getValue(), Objects.requireNonNullElse(objectId, ""), scope.scopeKey(), outcome.getValue(),
                reason == null ? null : reason.getValue(), recipients, json.valueToTree(detail),
                ApiExceptionHandler.correlationId()));
    }
}
