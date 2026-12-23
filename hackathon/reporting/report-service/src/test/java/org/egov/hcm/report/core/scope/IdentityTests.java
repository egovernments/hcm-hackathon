package org.egov.hcm.report.core.scope;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.Arrays;
import java.util.UUID;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.model.RequestInfo;
import org.egov.hcm.report.model.UserInfo;
import org.egov.hcm.report.model.UserInfoRolesInner;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class IdentityTests {

    private static final UUID USER = UUID.fromString("00000000-0000-4000-8000-000000000001");

    static RequestInfo request(UserInfo user) {
        return new RequestInfo("test-ui").userInfo(user);
    }

    static UserInfoRolesInner role(String code, String tenantId) {
        return new UserInfoRolesInner(code).tenantId(tenantId);
    }

    static UserInfo user(String tenantId, UserInfoRolesInner... roles) {
        return new UserInfo(USER, tenantId).roles(roles.length == 0 ? null : Arrays.asList(roles));
    }

    static void assertDenied(RequestInfo info, String requestedTenant) {
        assertThatThrownBy(() -> Identity.of(info, requestedTenant))
                .isInstanceOfSatisfying(ReportException.class, e -> assertThat(e.code()).isEqualTo(ErrorCode.SCOPE_DENIED));
    }

    @Test
    void identityComesFromUserInfo() {
        Identity identity = Identity.of(request(user("tenant.a",
                role("DISTRICT_SUPERVISOR", "tenant.a"), role("NATIONAL_SUPERVISOR", null),
                role("DISTRICT_SUPERVISOR", "tenant.a"))), "tenant.a");
        assertThat(identity).isEqualTo(new Identity(USER.toString(), "tenant.a",
                java.util.List.of("DISTRICT_SUPERVISOR", "NATIONAL_SUPERVISOR")));
    }

    @Test
    void rolesOfAnotherTenantAndBlankRolesAreIgnored() {
        Identity identity = Identity.of(request(user("tenant.a",
                role("NATIONAL_SUPERVISOR", "tenant.b"), role("NATIONAL_SUPERVISOR", "tenant.a.city"),
                role(" ", "tenant.a"), null, role("DISTRICT_SUPERVISOR", "tenant.a"))), "tenant.a");
        assertThat(identity.roles()).containsExactly("DISTRICT_SUPERVISOR");
    }

    @Test
    void noRolesGivesAnIdentityWithoutRoles() {
        assertThat(Identity.of(request(user("tenant.a")), null).roles()).isEmpty();
    }

    @Test
    void missingIdentityIsDenied() {
        assertDenied(null, "tenant.a");
        assertDenied(request(null), "tenant.a");
        assertDenied(request(new UserInfo().tenantId("tenant.a")), "tenant.a");
        assertDenied(request(new UserInfo().uuid(USER)), "tenant.a");
        assertDenied(request(new UserInfo(USER, " ")), null);
    }

    @ParameterizedTest
    @ValueSource(strings = {"tenant.b", "tenant.a.city", "tenant", "TENANT.A"})
    void requestTenantMustBeTheUserTenant(String requested) {
        assertDenied(request(user("tenant.a", role("NATIONAL_SUPERVISOR", "tenant.a"))), requested);
    }
}
