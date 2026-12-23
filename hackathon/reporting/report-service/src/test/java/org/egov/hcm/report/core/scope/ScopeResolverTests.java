package org.egov.hcm.report.core.scope;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Duration;
import java.time.LocalDate;
import java.util.List;
import org.egov.hcm.report.AnalyticsTestStore;
import org.egov.hcm.report.adapter.clickhouse.ClickHouseAnalyticsStore;
import org.egov.hcm.report.adapter.configfile.ConfigFileAdapter;
import org.egov.hcm.report.adapter.stafftable.StaffTableScope;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.port.ConfigPort;
import org.egov.hcm.report.port.ScopePort.Campaign;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.function.Executable;

class ScopeResolverTests {

    static final String NATIONAL = user(1);
    static final String DISTRICT_A1 = user(2);
    static final String DISTRICT_A2 = user(3);
    static final String NO_ASSIGNMENT = user(4);
    static final String DELETED = user(5);
    static final String OTHER_CAMPAIGN = user(6);
    static final String OTHER_TENANT = user(7);
    static final String FIXTURE_NOT_IN_HIERARCHY = user(8);
    static final String UNMAPPED_ASSIGNMENT_ROLE = user(9);
    static final String TWO_DISTRICTS = user(10);
    static final String DISTRICT_ROLE_AT_PROVINCE = user(11);
    static final String ROLELESS_AT_DISTRICT_A2 = user(12);
    static final String ROLELESS_AT_COUNTRY = user(13);
    static final String DISTRICT_AND_WAREHOUSE = user(14);
    static final String NATIONAL_ROLE = "NATIONAL_SUPERVISOR";
    static final String DISTRICT_ROLE = "DISTRICT_SUPERVISOR";

    static final ConfigPort CONFIG = new ConfigFileAdapter("../../hcm_report_templates.json", "config/role-mapping.json",
            "config/limits.json", "config/boundary-hierarchy.json");
    static final ClickHouseAnalyticsStore STORE = AnalyticsTestStore.store(Duration.ofSeconds(10), 1000);
    static final StaffTableScope STAFF = new StaffTableScope(STORE, CONFIG, "project_staff_entity", "user_id", "project_entity",
            "dm_campaign_hierarchy", "src/test/resources/fixtures/assignment-fixture.json");
    static final ScopeResolver RESOLVER = new ScopeResolver(STAFF, CONFIG, false, Duration.ZERO, Duration.ZERO, 100, Duration.ofSeconds(30));
    static final ScopeResolver ROLELESS = new ScopeResolver(STAFF, CONFIG, true, Duration.ZERO, Duration.ZERO, 100, Duration.ofSeconds(30));

    static String user(int n) {
        return "00000000-0000-4000-8000-%012d".formatted(n);
    }

    static ResolvedScope resolve(String user, String... roles) {
        return RESOLVER.resolve(new Identity(user, "tenant.a", List.of(roles)), "CTX-A");
    }

    static ResolvedScope resolveRoleless(String user, String... roles) {
        return ROLELESS.resolve(new Identity(user, "tenant.a", List.of(roles)), "CTX-A");
    }

    static void assertCode(Executable call, ErrorCode code) {
        assertThatThrownBy(call::execute)
                .isInstanceOfSatisfying(ReportException.class, e -> assertThat(e.code()).isEqualTo(code));
    }

    @AfterAll
    static void close() {
        STORE.close();
    }

    @Test
    void nationalUserSeesTheCampaign() {
        ResolvedScope scope = resolve(NATIONAL, NATIONAL_ROLE);
        assertThat(scope.role().role()).isEqualTo(NATIONAL_ROLE);
        assertThat(scope.level()).isEqualTo(1);
        assertThat(scope.boundaryType()).isEqualTo("COUNTRY");
        assertThat(scope.codes()).containsExactly("BND_COUNTRY_A");
        assertThat(scope.scopeKey()).isEqualTo("tenant.a|CTX-A|NATIONAL_SUPERVISOR|BND_COUNTRY_A");
        assertThat(scope.campaign()).isEqualTo(new Campaign("SMC", LocalDate.of(2026, 11, 1), LocalDate.of(2027, 1, 31)));
        assertThat(RESOLVER.narrow(scope, List.of("BND_DISTRICT_A2")).codes()).containsExactly("BND_DISTRICT_A2");
    }

    @Test
    void eachDistrictUserGetsOnlyTheirDistrict() {
        ResolvedScope a1 = resolve(DISTRICT_A1, DISTRICT_ROLE);
        assertThat(a1.codes()).containsExactly("BND_DISTRICT_A1");
        assertThat(a1.level()).isEqualTo(3);
        assertThat(a1.boundaryType()).isEqualTo("DISTRICT");
        assertThat(a1.scopeKey()).isEqualTo("tenant.a|CTX-A|DISTRICT_SUPERVISOR|BND_DISTRICT_A1");
        assertThat(resolve(DISTRICT_A2, DISTRICT_ROLE).codes()).containsExactly("BND_DISTRICT_A2");
    }

    @Test
    void requestOutsideTheSubtreeIsOutOfScope() {
        ResolvedScope a1 = resolve(DISTRICT_A1, DISTRICT_ROLE);
        assertCode(() -> RESOLVER.narrow(a1, List.of("BND_DISTRICT_A2")), ErrorCode.OUT_OF_SCOPE);
        assertCode(() -> RESOLVER.narrow(a1, List.of("BND_POST_A2_1")), ErrorCode.OUT_OF_SCOPE);
        assertCode(() -> RESOLVER.narrow(a1, List.of("BND_PROVINCE_A1")), ErrorCode.OUT_OF_SCOPE);
        assertCode(() -> RESOLVER.narrow(a1, List.of("BND_COUNTRY_A")), ErrorCode.OUT_OF_SCOPE);
        assertCode(() -> RESOLVER.narrow(a1, List.of("BND_UNKNOWN")), ErrorCode.OUT_OF_SCOPE);
        assertCode(() -> RESOLVER.narrow(a1, List.of("BND_POST_A1_1", "BND_POST_A2_1")), ErrorCode.OUT_OF_SCOPE);
        assertThatThrownBy(() -> RESOLVER.narrow(a1, List.of("BND_DISTRICT_A2")))
                .isInstanceOfSatisfying(ReportException.class, e -> assertThat(e.params()).containsEntry("boundaryCode", "BND_DISTRICT_A2")
                        .containsEntry("contextId", "CTX-A").containsEntry("boundaryCount", "1"));
    }

    @Test
    void requestInsideTheSubtreeNarrows() {
        ResolvedScope a1 = resolve(DISTRICT_A1, DISTRICT_ROLE);
        ResolvedScope narrowed = RESOLVER.narrow(a1, List.of("BND_POST_A1_2", "BND_POST_A1_1", "BND_POST_A1_1"));
        assertThat(narrowed.codes()).containsExactly("BND_POST_A1_1", "BND_POST_A1_2");
        assertThat(narrowed.level()).isEqualTo(4);
        assertThat(narrowed.boundaryType()).isEqualTo("ADMINISTRATIVE_POST");
        assertThat(narrowed.scopeKey()).isEqualTo(a1.scopeKey());
        assertThat(RESOLVER.narrow(a1, List.of("BND_DISTRICT_A1")).codes()).containsExactly("BND_DISTRICT_A1");
        assertThat(RESOLVER.narrow(a1, List.of())).isSameAs(a1);
        assertCode(() -> RESOLVER.narrow(a1, List.of("BND_DISTRICT_A1", "BND_POST_A1_1")), ErrorCode.INVALID_REQUEST);
        assertCode(() -> RESOLVER.narrow(a1, List.of(" ")), ErrorCode.INVALID_REQUEST);
    }

    @Test
    void noAssignmentNoMappedRoleOrNoBoundaryIsDenied() {
        assertCode(() -> resolve(NO_ASSIGNMENT, NATIONAL_ROLE), ErrorCode.SCOPE_DENIED);
        assertCode(() -> resolve(DELETED, DISTRICT_ROLE), ErrorCode.SCOPE_DENIED);
        assertCode(() -> resolve(OTHER_TENANT, DISTRICT_ROLE), ErrorCode.SCOPE_DENIED);
        assertCode(() -> resolve(DISTRICT_A1, "DISTRIBUTOR"), ErrorCode.SCOPE_DENIED);
        assertCode(() -> resolve(DISTRICT_A1), ErrorCode.SCOPE_DENIED);
        assertCode(() -> resolve(OTHER_CAMPAIGN, DISTRICT_ROLE), ErrorCode.SCOPE_DENIED);
        assertCode(() -> resolve(FIXTURE_NOT_IN_HIERARCHY, DISTRICT_ROLE), ErrorCode.SCOPE_DENIED);
        assertCode(() -> resolve(DISTRICT_ROLE_AT_PROVINCE, DISTRICT_ROLE), ErrorCode.SCOPE_DENIED);
        assertThatThrownBy(() -> resolve(NO_ASSIGNMENT, NATIONAL_ROLE))
                .isInstanceOfSatisfying(ReportException.class, e -> assertThat(e.params()).containsEntry("contextId", "CTX-A"));
    }

    @Test
    void assignmentRoleWinsOverAWiderRoleOnTheToken() {
        ResolvedScope scope = resolve(DISTRICT_A1, NATIONAL_ROLE, DISTRICT_ROLE);
        assertThat(scope.role().role()).isEqualTo(DISTRICT_ROLE);
        assertThat(scope.codes()).containsExactly("BND_DISTRICT_A1");
        assertThat(resolve(DISTRICT_A1, DISTRICT_ROLE, NATIONAL_ROLE).scopeKey()).isEqualTo(scope.scopeKey());
    }

    @Test
    void aTokenRoleThatNoAssignmentNamesGivesNothing() {
        assertCode(() -> resolve(DISTRICT_A1, NATIONAL_ROLE), ErrorCode.SCOPE_DENIED);
        assertCode(() -> resolveRoleless(DISTRICT_A1, NATIONAL_ROLE), ErrorCode.SCOPE_DENIED);
    }

    @Test
    void assignmentWithAnUnmappedRoleNeverLiftsToAWiderRole() {
        assertCode(() -> resolve(UNMAPPED_ASSIGNMENT_ROLE, NATIONAL_ROLE), ErrorCode.SCOPE_DENIED);
        assertCode(() -> resolveRoleless(UNMAPPED_ASSIGNMENT_ROLE, NATIONAL_ROLE), ErrorCode.SCOPE_DENIED);
        assertCode(() -> resolve(UNMAPPED_ASSIGNMENT_ROLE, DISTRICT_ROLE), ErrorCode.SCOPE_DENIED);
        assertThat(resolveRoleless(UNMAPPED_ASSIGNMENT_ROLE, NATIONAL_ROLE, DISTRICT_ROLE).codes()).containsExactly("BND_DISTRICT_A1");
    }

    @Test
    void rolelessAssignmentGivesExactlyItsOwnBoundaryOnlyWhenTheSwitchIsOn() {
        ResolvedScope district = resolveRoleless(ROLELESS_AT_DISTRICT_A2, DISTRICT_ROLE);
        assertThat(district.codes()).containsExactly("BND_DISTRICT_A2");
        assertThat(district.role().role()).isEqualTo(DISTRICT_ROLE);
        assertCode(() -> resolve(ROLELESS_AT_DISTRICT_A2, DISTRICT_ROLE), ErrorCode.SCOPE_DENIED);
        assertCode(() -> resolveRoleless(ROLELESS_AT_DISTRICT_A2, NATIONAL_ROLE), ErrorCode.SCOPE_DENIED);
        assertCode(() -> resolveRoleless(ROLELESS_AT_DISTRICT_A2, "HEALTH_FACILITY_SUPERVISOR"), ErrorCode.SCOPE_DENIED);
        assertThat(resolveRoleless(ROLELESS_AT_COUNTRY, NATIONAL_ROLE).codes()).containsExactly("BND_COUNTRY_A");
        assertCode(() -> resolve(ROLELESS_AT_COUNTRY, NATIONAL_ROLE), ErrorCode.SCOPE_DENIED);
    }

    @Test
    void rootsComeOnlyFromAssignmentsOfTheChosenRole() {
        assertThat(resolve(DISTRICT_AND_WAREHOUSE, DISTRICT_ROLE).codes()).containsExactly("BND_DISTRICT_A1");
        ResolvedScope warehouse = resolve(DISTRICT_AND_WAREHOUSE, "WAREHOUSE_MANAGER");
        assertThat(warehouse.codes()).containsExactly("BND_DISTRICT_A2");
        ResolvedScope both = resolve(DISTRICT_AND_WAREHOUSE, "WAREHOUSE_MANAGER", DISTRICT_ROLE);
        assertThat(both.role().role()).isEqualTo(DISTRICT_ROLE);
        assertThat(both.codes()).containsExactly("BND_DISTRICT_A1");
        assertThat(resolveRoleless(DISTRICT_AND_WAREHOUSE, NATIONAL_ROLE, DISTRICT_ROLE).codes()).containsExactly("BND_DISTRICT_A1");
    }

    @Test
    void deeperAssignmentOfTheSameRoleIsLiftedToTheRoleLevel() {
        ResolvedScope scope = resolve(DISTRICT_A2, DISTRICT_ROLE);
        assertThat(scope.codes()).containsExactly("BND_DISTRICT_A2");
        assertThat(scope.level()).isEqualTo(3);
    }

    @Test
    void severalAssignmentsGiveTheUnionOfRootsInAFixedOrder() {
        ResolvedScope scope = resolve(TWO_DISTRICTS, DISTRICT_ROLE);
        assertThat(scope.codes()).containsExactly("BND_DISTRICT_A1", "BND_DISTRICT_A2");
        assertThat(scope.scopeKey()).isEqualTo("tenant.a|CTX-A|DISTRICT_SUPERVISOR|BND_DISTRICT_A1,BND_DISTRICT_A2");
        assertCode(() -> RESOLVER.narrow(scope, List.of("BND_DISTRICT_A3")), ErrorCode.OUT_OF_SCOPE);
        assertThat(RESOLVER.narrow(scope, List.of("BND_POST_A2_1", "BND_POST_A1_1")).codes())
                .containsExactly("BND_POST_A1_1", "BND_POST_A2_1");
    }

    @Test
    void contextsComeFromTheAssignments() {
        assertThat(RESOLVER.contexts(new Identity(NATIONAL, "tenant.a", List.of(NATIONAL_ROLE)))).containsExactly("CTX-A", "CTX-B");
    }
}
