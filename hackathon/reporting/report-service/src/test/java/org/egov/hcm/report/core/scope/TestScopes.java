package org.egov.hcm.report.core.scope;

import java.util.List;

public final class TestScopes {

    private TestScopes() {
    }

    public static ResolvedScope of(String tenantId, String contextId, int level, String... codes) {
        return new ResolvedScope(tenantId, contextId, level, List.of(codes));
    }
}
