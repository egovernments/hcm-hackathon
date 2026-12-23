package org.egov.fieldwatch.web.access;

import java.util.List;
import org.egov.common.contract.request.Role;
import org.egov.common.contract.request.User;
import org.egov.fieldwatch.auth.AuthProperties;
import org.egov.fieldwatch.auth.Viewer;

/** Our signed-in user as HCM's User: one role for each level the user has somewhere. */
public final class HcmUsers {
    private HcmUsers() {}

    public static User of(Viewer viewer, String tenant, AuthProperties auth) {
        List<Role> roles = viewer.assignments().stream().map(area -> auth.roleOf(area.level())).distinct()
                .map(code -> Role.builder().code(code).name(code).tenantId(tenant).build()).toList();
        return User.builder().uuid(viewer.userId()).userName(viewer.userId()).type("EMPLOYEE").tenantId(tenant).roles(roles).build();
    }
}
