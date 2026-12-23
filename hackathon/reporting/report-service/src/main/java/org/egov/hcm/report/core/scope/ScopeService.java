package org.egov.hcm.report.core.scope;

import java.util.Collection;
import java.util.List;
import java.util.Map;
import org.egov.hcm.report.core.audit.Audit;
import org.egov.hcm.report.error.ApiExceptionHandler;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.AuditAction;
import org.egov.hcm.report.model.AuditEvent.ObjectTypeEnum;
import org.egov.hcm.report.model.AuditEvent.OutcomeEnum;
import org.egov.hcm.report.model.ErrorCode;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

@Component
public class ScopeService {

    private static final Logger log = LoggerFactory.getLogger(ScopeService.class);

    private final ScopeResolver resolver;
    private final Audit audit;

    public ScopeService(ScopeResolver resolver, Audit audit) {
        this.resolver = resolver;
        this.audit = audit;
    }

    public ResolvedScope resolve(Identity identity, String contextId, Collection<String> boundaryCodes,
            ObjectTypeEnum objectType, String objectId) {
        ResolvedScope scope = resolver.resolve(identity, contextId);
        try {
            return resolver.narrow(scope, boundaryCodes);
        } catch (ReportException e) {
            if (e.code() == ErrorCode.OUT_OF_SCOPE) {
                refused(scope, boundaryCodes, objectType, objectId, e);
            }
            throw e;
        }
    }

    private void refused(ResolvedScope scope, Collection<String> boundaryCodes, ObjectTypeEnum objectType,
            String objectId, ReportException refusal) {
        try {
            audit.record(scope, AuditAction.SCOPE_REFUSED, objectType, objectId, OutcomeEnum.REFUSED,
                    ErrorCode.OUT_OF_SCOPE, List.of(), Map.of("boundaryCount", boundaryCodes.stream().distinct().count()));
        } catch (RuntimeException failure) {
            log.error("code={} audit=failed correlationId={} cause={}", refusal.code(), ApiExceptionHandler.correlationId(),
                    failure.getClass().getSimpleName());
            refusal.addSuppressed(failure);
        }
    }
}
