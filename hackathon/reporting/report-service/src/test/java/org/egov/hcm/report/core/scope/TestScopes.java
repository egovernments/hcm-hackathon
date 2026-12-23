package org.egov.hcm.report.core.scope;

import java.util.List;

public final class TestScopes {

    private TestScopes() {
    }

    public static ResolvedScope of(String tenantId, String contextId, int level, String... codes) {
        return new ResolvedScope(tenantId, contextId, "00000000-0000-4000-8000-000000000000", null, level, null,
                List.of(codes), null, null);
    }
}
