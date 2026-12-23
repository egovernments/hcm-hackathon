package org.egov.hcm.report.core.scope;

import java.util.List;
import java.util.Map;
import java.util.Objects;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.model.RequestInfo;
import org.egov.hcm.report.model.UserInfo;
import org.egov.hcm.report.model.UserInfoRolesInner;

public record Identity(String uuid, String tenantId, List<String> roles) {

    public Identity {
        roles = List.copyOf(roles);
    }

    public static Identity of(RequestInfo info, String requestedTenantId) {
        UserInfo user = info == null ? null : info.getUserInfo();
        if (user == null || user.getUuid() == null || user.getTenantId() == null || user.getTenantId().isBlank()) {
            throw denied("The request carries no verified user.");
        }
        String tenantId = user.getTenantId();
        if (requestedTenantId != null && !requestedTenantId.equals(tenantId)) {
            throw denied("The requested tenant is not the tenant of the user.");
        }
        List<String> roles = user.getRoles() == null ? List.of() : user.getRoles().stream()
                .filter(Objects::nonNull)
                .filter(role -> role.getTenantId() == null || role.getTenantId().equals(tenantId))
                .map(UserInfoRolesInner::getCode)
                .filter(code -> code != null && !code.isBlank())
                .distinct()
                .toList();
        return new Identity(user.getUuid().toString(), tenantId, roles);
    }

    private static ReportException denied(String description) {
        return new ReportException(ErrorCode.SCOPE_DENIED, "You have no reporting access.", description, Map.of());
    }
}
