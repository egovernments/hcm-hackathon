package org.egov.hcm.report.port;

import java.time.LocalDate;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import org.egov.hcm.report.core.scope.ResolvedScope;

public interface ScopePort {

    record Campaign(String id, String number, String name, String type, LocalDate startDate, LocalDate endDate) {
    }

    record Context(Campaign campaign, List<List<String>> roots) {

        public Context {
            roots = List.copyOf(roots);
        }
    }

    List<Context> contexts(String tenantId, String userUuid);

    List<Context> campaigns(String tenantId);

    Map<String, List<String>> paths(ResolvedScope scope, Collection<String> codes);
}
