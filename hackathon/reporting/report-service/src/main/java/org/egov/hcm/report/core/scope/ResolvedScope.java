package org.egov.hcm.report.core.scope;

import java.util.List;
import org.egov.hcm.report.core.config.RoleAccess;
import org.egov.hcm.report.port.ScopePort.Campaign;

public final class ResolvedScope {

    private final String tenantId;
    private final String contextId;
    private final String userUuid;
    private final RoleAccess role;
    private final int level;
    private final String boundaryType;
    private final List<String> codes;
    private final String scopeKey;
    private final Campaign campaign;

    ResolvedScope(String tenantId, String contextId, String userUuid, RoleAccess role, int level, String boundaryType,
            List<String> codes, String scopeKey, Campaign campaign) {
        this.tenantId = tenantId;
        this.contextId = contextId;
        this.userUuid = userUuid;
        this.role = role;
        this.level = level;
        this.boundaryType = boundaryType;
        this.codes = List.copyOf(codes);
        this.scopeKey = scopeKey;
        this.campaign = campaign;
    }

    ResolvedScope narrowed(int level, String boundaryType, List<String> codes) {
        return new ResolvedScope(tenantId, contextId, userUuid, role, level, boundaryType, codes, scopeKey, campaign);
    }

    public String tenantId() {
        return tenantId;
    }

    public String contextId() {
        return contextId;
    }

    public String userUuid() {
        return userUuid;
    }

    public RoleAccess role() {
        return role;
    }

    public int level() {
        return level;
    }

    public String boundaryType() {
        return boundaryType;
    }

    public List<String> codes() {
        return codes;
    }

    public String scopeKey() {
        return scopeKey;
    }

    public Campaign campaign() {
        return campaign;
    }
}
