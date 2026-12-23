package org.egov.hcm.report.port;

import java.time.LocalDate;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import org.egov.hcm.report.core.scope.ResolvedScope;

public interface ScopePort {

    record Assignment(String projectId, String role, String boundaryCode, List<String> path) {

        public Assignment {
            path = List.copyOf(path);
        }
    }

    record Campaign(String type, LocalDate startDate, LocalDate endDate) {
    }

    record Assignments(List<Assignment> assignments, Campaign campaign) {

        public Assignments {
            assignments = List.copyOf(assignments);
        }
    }

    List<String> contexts(String tenantId, String userUuid);

    Assignments assignments(String tenantId, String userUuid, String contextId);

    Map<String, List<String>> paths(ResolvedScope scope, Collection<String> codes);
}
