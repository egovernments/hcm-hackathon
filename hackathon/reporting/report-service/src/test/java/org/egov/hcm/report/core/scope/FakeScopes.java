package org.egov.hcm.report.core.scope;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;

import java.util.Collection;
import java.util.List;
import java.util.Map;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.port.ConfigPort;

public final class FakeScopes {

    public static final String TENANT = "tenant.a";
    public static final String CONTEXT = "CTX-A";
    public static final String NATIONAL = "NATIONAL_SUPERVISOR";
    public static final String DISTRICT = "DISTRICT_SUPERVISOR";

    private FakeScopes() {
    }

    public static void stub(ScopeResolver resolver, ConfigPort config) {
        doAnswer(call -> {
            Identity identity = call.getArgument(0);
            if (CONTEXT.equals(call.getArgument(1)) && TENANT.equals(identity.tenantId())) {
                if (identity.roles().contains(NATIONAL)) {
                    return TestScopes.forUser(identity.uuid(), TENANT, CONTEXT, config.role(NATIONAL).orElseThrow(), "SMC", 1, "BND_COUNTRY_A");
                }
                if (identity.roles().contains(DISTRICT)) {
                    return TestScopes.forUser(identity.uuid(), TENANT, CONTEXT, config.role(DISTRICT).orElseThrow(), "SMC", 3, "BND_DISTRICT_A1");
                }
            }
            throw new ReportException(ErrorCode.SCOPE_DENIED, "You have no reporting access for this campaign.", "Test.", Map.of());
        }).when(resolver).resolve(any(), any());
        doAnswer(call -> {
            ResolvedScope scope = call.getArgument(0);
            Collection<String> codes = call.getArgument(1);
            if (codes == null || codes.isEmpty()) {
                return scope;
            }
            if (scope.level() > 1 && codes.stream().anyMatch(code -> !code.contains("_A1"))) {
                throw new ReportException(ErrorCode.OUT_OF_SCOPE, "The requested area is outside your assigned areas.", "Test.", Map.of());
            }
            return codes.iterator().next().contains("DISTRICT") ? scope.narrowed(3, "DISTRICT", List.copyOf(codes))
                    : scope.narrowed(4, "ADMINISTRATIVE_POST", List.copyOf(codes));
        }).when(resolver).narrow(any(), any());
    }
}
