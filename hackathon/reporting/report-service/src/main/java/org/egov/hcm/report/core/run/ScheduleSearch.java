package org.egov.hcm.report.core.run;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.egov.hcm.report.core.scope.Identity;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.core.scope.ScopeResolver;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.model.RequestInfo;
import org.egov.hcm.report.model.Schedule;
import org.egov.hcm.report.model.ScheduleSearchRequestCriteria;
import org.egov.hcm.report.model.ScheduleStatus;
import org.egov.hcm.report.store.Page;
import org.egov.hcm.report.store.ScheduleRepository;
import org.egov.hcm.report.store.ScheduleRepository.Area;
import org.egov.hcm.report.store.ScheduleRepository.Query;
import org.springframework.stereotype.Component;

@Component
public class ScheduleSearch {

    public record Found(List<Schedule> schedules, long totalCount) {
    }

    private final ScopeResolver resolver;
    private final ScheduleRepository schedules;
    private final ScheduleViews views;

    public ScheduleSearch(ScopeResolver resolver, ScheduleRepository schedules, ScheduleViews views) {
        this.resolver = resolver;
        this.schedules = schedules;
        this.views = views;
    }

    public Found search(RequestInfo info, ScheduleSearchRequestCriteria criteria, int limit, int offset) {
        Identity identity = Identity.of(info, criteria.getTenantId());
        List<Area> areas = new ArrayList<>();
        if (criteria.getContextId() != null) {
            areas.add(area(resolver.resolve(identity, criteria.getContextId())));
        } else {
            for (String contextId : resolver.contexts(identity)) {
                try {
                    areas.add(area(resolver.resolve(identity, contextId)));
                } catch (ReportException e) {
                    if (e.code() != ErrorCode.SCOPE_DENIED) {
                        throw e;
                    }
                }
            }
            if (areas.isEmpty()) {
                throw new ReportException(ErrorCode.SCOPE_DENIED, "You have no reporting access.",
                        "No campaign gives you reporting access.", Map.of());
            }
        }
        Page<ScheduleRepository.Schedule> page = schedules.search(new Query(identity.tenantId(), UUID.fromString(identity.uuid()),
                areas, criteria.getIds(),
                criteria.getStatus() == null ? null : criteria.getStatus().stream().map(ScheduleStatus::getValue).toList(),
                Boolean.TRUE.equals(criteria.getMine()), limit, offset));
        return new Found(page.items().stream().map(views::toModel).toList(), page.totalCount());
    }

    private static Area area(ResolvedScope scope) {
        return new Area(scope.contextId(), scope.scopeKey(), scope.role().historyVisibility());
    }
}
