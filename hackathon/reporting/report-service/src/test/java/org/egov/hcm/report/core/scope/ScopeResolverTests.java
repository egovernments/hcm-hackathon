package org.egov.hcm.report.core.scope;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Duration;
import java.time.LocalDate;
import java.util.List;
import org.egov.hcm.report.AnalyticsTestStore;
import org.egov.hcm.report.TestPlatformDb;
import org.egov.hcm.report.adapter.configfile.ConfigFileAdapter;
import org.egov.hcm.report.adapter.projecttree.ProjectTree;
import org.egov.hcm.report.adapter.projecttree.ProjectTreeScope;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.port.ConfigPort;
import org.egov.hcm.report.port.ScopePort.Campaign;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.function.Executable;

class ScopeResolverTests {

    static final String NATIONAL_ROLE = "NATIONAL_SUPERVISOR";
    static final String DISTRICT_ROLE = "DISTRICT_SUPERVISOR";
    static final String FACILITY_ROLE = "HEALTH_FACILITY_SUPERVISOR";

    static final ConfigPort CONFIG = new ConfigFileAdapter("../../hcm_report_templates.json", "config/role-mapping.json",
            "config/limits.json", "config/boundary-hierarchy.json");
    static final ProjectTreeScope PORT = new ProjectTreeScope(TestPlatformDb.directory(TestPlatformDb.url()),
            AnalyticsTestStore.store(Duration.ofSeconds(10), 1000), CONFIG,
            new ProjectTree(new ProjectTree.Tables("stg_project", "stg_project_address", "stg_project_task")));
    static final ScopeResolver RESOLVER = new ScopeResolver(PORT, CONFIG, Duration.ZERO, Duration.ZERO, 100, Duration.ofSeconds(30));

    static ResolvedScope resolve(String user, String... roles) {
        return RESOLVER.resolve(new Identity(user, "north", List.of(roles)), "n0");
    }

    static ResolvedScope south(String... roles) {
        return RESOLVER.resolve(new Identity(TestPlatformDb.SOUTH_UNMAPPED_USER, "south", List.of(roles)), "s0");
    }

    static void assertCode(Executable call, ErrorCode code) {
        assertThatThrownBy(call::execute)
                .isInstanceOfSatisfying(ReportException.class, e -> assertThat(e.code()).isEqualTo(code));
    }

    @Test
    void aTopLevelJurisdictionGivesTheWholeSelectedCampaign() {
        ResolvedScope scope = resolve(TestPlatformDb.TOP_USER, NATIONAL_ROLE);
        assertThat(scope.role().role()).isEqualTo(NATIONAL_ROLE);
        assertThat(scope.level()).isEqualTo(1);
        assertThat(scope.boundaryType()).isEqualTo("COUNTRY");
        assertThat(scope.codes()).containsExactly("N_LAND");
        assertThat(scope.scopeKey()).isEqualTo("north|n0|NATIONAL_SUPERVISOR|N_LAND");
        assertThat(scope.campaign()).isEqualTo(new Campaign("n0", "REF-n0", "North round campaign", "TYPE-A",
                LocalDate.of(2026, 1, 1), LocalDate.of(2026, 1, 31)));
        assertThat(RESOLVER.narrow(scope, List.of("N_D2")).codes()).containsExactly("N_D2");
        assertThat(RESOLVER.resolve(new Identity(TestPlatformDb.TOP_USER, "north", List.of(NATIONAL_ROLE)), "m0").codes())
                .containsExactly("M_LAND");
        assertThat(south(NATIONAL_ROLE).scopeKey()).isEqualTo("south|s0|NATIONAL_SUPERVISOR|S_LAND");
    }

    @Test
    void aLowerJurisdictionGivesExactlyItsArea() {
        ResolvedScope scope = resolve(TestPlatformDb.DISTRICT_USER, DISTRICT_ROLE);
        assertThat(scope.codes()).containsExactly("N_D1");
        assertThat(scope.level()).isEqualTo(3);
        assertThat(scope.boundaryType()).isEqualTo("DISTRICT");
        assertThat(scope.role().personalData()).isTrue();
        assertThat(scope.scopeKey()).isEqualTo("north|n0|DISTRICT_SUPERVISOR|N_D1");
    }

    @Test
    void severalJurisdictionsGiveTheUnionAtTheHighestLevel() {
        ResolvedScope two = resolve(TestPlatformDb.TWO_DISTRICTS_USER, DISTRICT_ROLE);
        assertThat(two.codes()).containsExactly("N_D1", "N_D2");
        assertThat(two.scopeKey()).isEqualTo("north|n0|DISTRICT_SUPERVISOR|N_D1,N_D2");
        ResolvedScope mixed = resolve(TestPlatformDb.STATE_AND_DISTRICT_USER, DISTRICT_ROLE);
        assertThat(mixed.codes()).containsExactly("N_P1");
        assertThat(mixed.boundaryType()).isEqualTo("PROVINCE");
    }

    @Test
    void theRoleAtTheLevelOfTheAreaWinsElseTheDeepest() {
        assertThat(resolve(TestPlatformDb.DISTRICT_USER, NATIONAL_ROLE, FACILITY_ROLE, "WAREHOUSE_MANAGER", DISTRICT_ROLE).role().role())
                .isEqualTo(DISTRICT_ROLE);
        assertThat(resolve(TestPlatformDb.TOP_USER, DISTRICT_ROLE, NATIONAL_ROLE).role().role()).isEqualTo(NATIONAL_ROLE);
        assertThat(resolve(TestPlatformDb.TOP_USER, DISTRICT_ROLE, FACILITY_ROLE, "NO_SUCH_ROLE").role().role()).isEqualTo(FACILITY_ROLE);
        assertThat(resolve(TestPlatformDb.DISTRICT_USER, NATIONAL_ROLE).codes()).containsExactly("N_D1");
    }

    @Test
    void anAreaAboveTheRoleLevelHidesPersonalData() {
        assertThat(CONFIG.role(FACILITY_ROLE).orElseThrow().personalData()).isTrue();
        assertThat(resolve(TestPlatformDb.TOP_FACILITY_USER, FACILITY_ROLE).role().personalData()).isFalse();
        assertThat(resolve(TestPlatformDb.DISTRICT_USER, FACILITY_ROLE).role().personalData()).isFalse();
        assertThat(south(DISTRICT_ROLE).role().personalData()).isFalse();
        assertThat(CONFIG.role(FACILITY_ROLE).orElseThrow().personalData()).isTrue();
    }

    @Test
    void onlyUnmappedRolesGiveTheDefaultAccessInEitherTenant() {
        assertThat(resolve(TestPlatformDb.DISTRICT_USER, "NO_SUCH_ROLE").scopeKey()).isEqualTo("north|n0|*|N_D1");
        assertThat(south("FIELD_WORKER").scopeKey()).isEqualTo("south|s0|*|S_LAND");
        assertThat(south("FIELD_WORKER").role().personalData()).isFalse();
        assertCode(() -> south(), ErrorCode.SCOPE_DENIED);
    }

    @Test
    void requestOutsideTheSubtreeIsOutOfScope() {
        ResolvedScope scope = resolve(TestPlatformDb.DISTRICT_USER, DISTRICT_ROLE);
        for (String code : List.of("N_D2", "N_A21", "N_P1", "N_LAND", "S_P1", "UNKNOWN")) {
            assertCode(() -> RESOLVER.narrow(scope, List.of(code)), ErrorCode.OUT_OF_SCOPE);
        }
        assertCode(() -> RESOLVER.narrow(scope, List.of("N_A11", "N_A21")), ErrorCode.OUT_OF_SCOPE);
        assertThatThrownBy(() -> RESOLVER.narrow(scope, List.of("N_D2")))
                .isInstanceOfSatisfying(ReportException.class, e -> assertThat(e.params()).containsEntry("boundaryCode", "N_D2")
                        .containsEntry("contextId", "n0").containsEntry("boundaryCount", "1"));
    }

    @Test
    void requestInsideTheSubtreeNarrows() {
        ResolvedScope scope = resolve(TestPlatformDb.DISTRICT_USER, DISTRICT_ROLE);
        ResolvedScope narrowed = RESOLVER.narrow(scope, List.of("N_A12", "N_A11", "N_A11"));
        assertThat(narrowed.codes()).containsExactly("N_A11", "N_A12");
        assertThat(narrowed.level()).isEqualTo(4);
        assertThat(narrowed.boundaryType()).isEqualTo("ADMINISTRATIVE_POST");
        assertThat(narrowed.scopeKey()).isEqualTo(scope.scopeKey());
        assertThat(RESOLVER.narrow(scope, List.of("N_D1")).codes()).containsExactly("N_D1");
        assertThat(RESOLVER.narrow(scope, List.of())).isSameAs(scope);
        assertCode(() -> RESOLVER.narrow(scope, List.of("N_D1", "N_A11")), ErrorCode.INVALID_REQUEST);
        assertCode(() -> RESOLVER.narrow(scope, List.of(" ")), ErrorCode.INVALID_REQUEST);
    }

    @Test
    void noJurisdictionNoMappedRoleOrAnotherCampaignIsDenied() {
        assertCode(() -> resolve(TestPlatformDb.USER_WITHOUT_HRMS, NATIONAL_ROLE), ErrorCode.SCOPE_DENIED);
        assertCode(() -> resolve(TestPlatformDb.INACTIVE_USER, NATIONAL_ROLE), ErrorCode.SCOPE_DENIED);
        assertCode(() -> resolve(TestPlatformDb.ELSEWHERE_USER, DISTRICT_ROLE), ErrorCode.SCOPE_DENIED);
        assertCode(() -> resolve(TestPlatformDb.TOP_USER), ErrorCode.SCOPE_DENIED);
        for (String campaign : List.of("s0", "ne0", "n1", "unknown")) {
            assertCode(() -> RESOLVER.resolve(new Identity(TestPlatformDb.TOP_USER, "north", List.of(NATIONAL_ROLE)), campaign),
                    ErrorCode.SCOPE_DENIED);
        }
        assertCode(() -> RESOLVER.resolve(new Identity(TestPlatformDb.DISTRICT_USER, "north", List.of(DISTRICT_ROLE)), "m0"),
                ErrorCode.SCOPE_DENIED);
        assertThatThrownBy(() -> resolve(TestPlatformDb.USER_WITHOUT_HRMS, NATIONAL_ROLE))
                .isInstanceOfSatisfying(ReportException.class, e -> assertThat(e.params()).containsEntry("contextId", "n0"));
    }

    @Test
    void contextsAreTheCoveredCampaigns() {
        assertThat(RESOLVER.contexts(new Identity(TestPlatformDb.TOP_USER, "north", List.of(NATIONAL_ROLE)))).containsExactly("n0", "m0");
        assertThat(RESOLVER.contexts(new Identity(TestPlatformDb.DISTRICT_USER, "north", List.of(DISTRICT_ROLE)))).containsExactly("n0");
    }
}
