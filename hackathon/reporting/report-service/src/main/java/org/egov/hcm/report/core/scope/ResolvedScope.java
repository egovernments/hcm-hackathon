package org.egov.hcm.report.core.scope;

import java.util.List;

public final class ResolvedScope {

    private final String tenantId;
    private final String contextId;
    private final int level;
    private final List<String> codes;

    ResolvedScope(String tenantId, String contextId, int level, List<String> codes) {
        this.tenantId = tenantId;
        this.contextId = contextId;
        this.level = level;
        this.codes = List.copyOf(codes);
    }

    public String tenantId() {
        return tenantId;
    }

    public String contextId() {
        return contextId;
    }

    public int level() {
        return level;
    }

    public List<String> codes() {
        return codes;
    }
}
