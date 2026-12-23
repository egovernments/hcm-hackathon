package org.egov.hcm.report.core.run;

import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.egov.hcm.report.core.audit.Audit;
import org.egov.hcm.report.core.config.RoleAccess.HistoryVisibility;
import org.egov.hcm.report.core.scope.Identity;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.core.scope.ScopeResolver;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.AuditAction;
import org.egov.hcm.report.model.AuditEvent.ObjectTypeEnum;
import org.egov.hcm.report.model.AuditEvent.OutcomeEnum;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.model.Feature;
import org.egov.hcm.report.model.RequestInfo;
import org.egov.hcm.report.model.Schedule;
import org.egov.hcm.report.model.ScheduleStatus;
import org.egov.hcm.report.store.ScheduleRepository;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

@Component
public class ScheduleCancellation {

    private static final Set<String> FINISHED = Set.of(ScheduleStatus.CANCELLED.getValue(), ScheduleStatus.ENDED.getValue());

    private final ScopeResolver resolver;
    private final ScheduleRepository schedules;
    private final ScheduleViews views;
    private final Audit audit;

    public ScheduleCancellation(ScopeResolver resolver, ScheduleRepository schedules, ScheduleViews views, Audit audit) {
        this.resolver = resolver;
        this.schedules = schedules;
        this.views = views;
        this.audit = audit;
    }

    @Transactional
    public Schedule cancel(RequestInfo info, String tenantId, UUID id) {
        Identity identity = Identity.of(info, tenantId);
        ScheduleRepository.Schedule found = schedules.find(id, identity.tenantId()).orElseThrow(ScheduleViews::notFound);
        ResolvedScope scope;
        try {
            scope = resolver.resolve(identity, found.contextId());
        } catch (ReportException e) {
            if (e.code() == ErrorCode.SCOPE_DENIED) {
                throw ScheduleViews.notFound();
            }
            throw e;
        }
        boolean owner = found.owner().toString().equals(identity.uuid());
        boolean visible = owner || scope.role().historyVisibility() == HistoryVisibility.SCOPE
                && scope.scopeKey().equals(found.scopeKey());
        if (!visible) {
            throw ScheduleViews.notFound();
        }
        if (!owner) {
            throw new ReportException(ErrorCode.FEATURE_NOT_ALLOWED, "Only the owner can cancel this schedule.",
                    "The schedule belongs to another user.", Map.of("feature", Feature.SCHEDULE.getValue()));
        }
        if (!FINISHED.contains(found.status()) && schedules.cancel(id, found.tenantId())) {
            audit.record(scope, AuditAction.SCHEDULE_CANCELLED, ObjectTypeEnum.SCHEDULE, id.toString(),
                    OutcomeEnum.SUCCESS, null, List.of(), Map.of());
        }
        return views.toModel(schedules.find(id, found.tenantId()).orElseThrow());
    }
}
