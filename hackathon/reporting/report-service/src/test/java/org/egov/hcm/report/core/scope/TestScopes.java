package org.egov.hcm.report.core.scope;

import java.time.LocalDate;
import java.util.List;
import org.egov.hcm.report.core.config.RoleAccess;
import org.egov.hcm.report.port.ScopePort.Campaign;

public final class TestScopes {

    private TestScopes() {
    }

    public static ResolvedScope of(String tenantId, String contextId, int level, String... codes) {
        return new ResolvedScope(tenantId, contextId, "00000000-0000-4000-8000-000000000000", null, level, null,
                List.of(codes), null, campaign(contextId, null));
    }

    public static ResolvedScope of(String tenantId, String contextId, RoleAccess role, String campaignType, int level,
            String... codes) {
        return forUser("00000000-0000-4000-8000-000000000000", tenantId, contextId, role, campaignType, level, codes);
    }

    static ResolvedScope forUser(String userUuid, String tenantId, String contextId, RoleAccess role, String campaignType,
            int level, String... codes) {
        return new ResolvedScope(tenantId, contextId, userUuid, role, level, null,
                List.of(codes), String.join("|", tenantId, contextId, role.role(), String.join(",", codes)),
                campaign(contextId, campaignType));
    }

    public static ResolvedScope named(String campaignName, ResolvedScope scope) {
        return new ResolvedScope(scope.tenantId(), scope.contextId(), scope.userUuid(), scope.role(), scope.level(), scope.boundaryType(),
                scope.codes(), scope.scopeKey(), new Campaign(scope.contextId(), "REF-" + scope.contextId(), campaignName,
                scope.campaign().type(), null, null));
    }

    private static Campaign campaign(String contextId, String type) {
        return new Campaign(contextId, "REF-" + contextId, null, type, null, null);
    }

    public static ResolvedScope of(String tenantId, String contextId, String userUuid, RoleAccess role, int level,
            LocalDate campaignEnd, String... codes) {
        return dated(tenantId, contextId, userUuid, role, level, null, campaignEnd, codes);
    }

    public static ResolvedScope of(String tenantId, String contextId, RoleAccess role, int level, LocalDate campaignStart,
            LocalDate campaignEnd, String... codes) {
        return dated(tenantId, contextId, "00000000-0000-4000-8000-000000000000", role, level, campaignStart, campaignEnd, codes);
    }

    private static ResolvedScope dated(String tenantId, String contextId, String userUuid, RoleAccess role, int level,
            LocalDate campaignStart, LocalDate campaignEnd, String... codes) {
        return new ResolvedScope(tenantId, contextId, userUuid, role, level, role.scopeLevel(), List.of(codes),
                String.join("|", tenantId, contextId, role.role(), String.join(",", codes)),
                new Campaign(contextId, "REF-" + contextId, null, null, campaignStart, campaignEnd));
    }
}
