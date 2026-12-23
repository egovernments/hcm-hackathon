package org.egov.hcm.report.adapter.stafftable;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Duration;
import java.time.LocalDate;
import java.util.List;
import org.egov.hcm.report.AnalyticsTestStore;
import org.egov.hcm.report.adapter.clickhouse.ClickHouseAnalyticsStore;
import org.egov.hcm.report.adapter.configfile.ConfigFileAdapter;
import org.egov.hcm.report.core.scope.TestScopes;
import org.egov.hcm.report.port.ConfigPort;
import org.egov.hcm.report.port.ScopePort.Assignment;
import org.egov.hcm.report.port.ScopePort.Assignments;
import org.egov.hcm.report.port.ScopePort.Campaign;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;

class StaffTableScopeTests {

    static final String FIXTURE = "src/test/resources/fixtures/assignment-fixture.json";
    static final String NATIONAL = user(1);
    static final String DISTRICT_A1 = user(2);
    static final String DISTRICT_A2 = user(3);
    static final String NO_ASSIGNMENT = user(4);
    static final String DELETED = user(5);
    static final String OTHER_CAMPAIGN = user(6);
    static final String OTHER_TENANT = user(7);
    static final String FIXTURE_NOT_IN_HIERARCHY = user(8);

    static final ConfigPort CONFIG = new ConfigFileAdapter("../../hcm_report_templates.json", "config/role-mapping.json",
            "config/limits.json", "config/boundary-hierarchy.json");
    private static final ClickHouseAnalyticsStore STORE = AnalyticsTestStore.store(Duration.ofSeconds(10), 1000);
    private static final StaffTableScope SCOPE = scope(FIXTURE);

    static String user(int n) {
        return "00000000-0000-4000-8000-%012d".formatted(n);
    }

    static StaffTableScope scope(String fixture) {
        return new StaffTableScope(STORE, CONFIG, "project_staff_entity", "user_id", "project_entity",
                "dm_campaign_hierarchy", fixture);
    }

    @AfterAll
    static void close() {
        STORE.close();
    }

    @Test
    void nationalAssignmentCarriesItsPathAndTheCampaignFacts() {
        Assignments found = SCOPE.assignments("tenant.a", NATIONAL, "CTX-A");
        assertThat(found.assignments()).containsExactly(
                new Assignment("PRJ-A-1", "NATIONAL_SUPERVISOR", "BND_COUNTRY_A", List.of("BND_COUNTRY_A")));
        assertThat(found.campaign()).isEqualTo(new Campaign("SMC", LocalDate.of(2026, 11, 1), LocalDate.of(2027, 1, 31)));
    }

    @Test
    void fixtureSuppliesTheBoundaryWhenTheStaffRowHasNone() {
        assertThat(SCOPE.assignments("tenant.a", DISTRICT_A1, "CTX-A").assignments()).containsExactly(
                new Assignment("PRJ-A-2", "DISTRICT_SUPERVISOR", "BND_DISTRICT_A1",
                        List.of("BND_COUNTRY_A", "BND_PROVINCE_A1", "BND_DISTRICT_A1")));
        assertThat(scope("").assignments("tenant.a", DISTRICT_A1, "CTX-A").assignments()).containsExactly(
                new Assignment("PRJ-A-2", "DISTRICT_SUPERVISOR", null, List.of()));
    }

    @Test
    void staffBoundaryWinsOverTheFixture() {
        assertThat(SCOPE.assignments("tenant.a", DISTRICT_A2, "CTX-A").assignments()).containsExactly(
                new Assignment("PRJ-A-3", "DISTRICT_SUPERVISOR", "BND_POST_A2_1",
                        List.of("BND_COUNTRY_A", "BND_PROVINCE_A1", "BND_DISTRICT_A2", "BND_POST_A2_1")));
    }

    @Test
    void fixtureNeverCreatesAnAssignment() {
        assertThat(SCOPE.assignments("tenant.a", NO_ASSIGNMENT, "CTX-A").assignments()).isEmpty();
        assertThat(SCOPE.assignments("tenant.a", OTHER_CAMPAIGN, "CTX-A").assignments()).isEmpty();
    }

    @Test
    void fixtureCodeOutsideTheCampaignHierarchyHasNoPath() {
        assertThat(SCOPE.assignments("tenant.a", FIXTURE_NOT_IN_HIERARCHY, "CTX-A").assignments()).containsExactly(
                new Assignment("PRJ-A-2", "DISTRICT_SUPERVISOR", "BND_DISTRICT_ZZ", List.of()));
    }

    @Test
    void deletedAnotherCampaignAndAnotherTenantGiveNothing() {
        assertThat(SCOPE.assignments("tenant.a", DELETED, "CTX-A").assignments()).isEmpty();
        assertThat(SCOPE.assignments("tenant.a", OTHER_TENANT, "CTX-A").assignments()).isEmpty();
        assertThat(SCOPE.assignments("tenant.b", OTHER_TENANT, "CTX-A").assignments()).singleElement()
                .extracting(Assignment::path).isEqualTo(List.of("BND_COUNTRY_B", "BND_PROVINCE_X1", "BND_DISTRICT_X1"));
    }

    @Test
    void contextsListTheCampaignsOfTheUser() {
        assertThat(SCOPE.contexts("tenant.a", NATIONAL)).containsExactly("CTX-A", "CTX-B");
        assertThat(SCOPE.contexts("tenant.a", OTHER_CAMPAIGN)).containsExactly("CTX-B");
        assertThat(SCOPE.contexts("tenant.a", DELETED)).isEmpty();
        assertThat(SCOPE.contexts("tenant.a", OTHER_TENANT)).isEmpty();
    }

    @Test
    void scopedPathsReturnOnlyCodesInsideTheScopeSubtree() {
        assertThat(SCOPE.paths(TestScopes.of("tenant.a", "CTX-A", 3, "BND_DISTRICT_A1"),
                List.of("BND_POST_A1_1", "BND_POST_A2_1", "BND_PROVINCE_A1", "BND_DISTRICT_B1")))
                .containsOnlyKeys("BND_POST_A1_1", "BND_PROVINCE_A1")
                .containsEntry("BND_POST_A1_1", List.of("BND_COUNTRY_A", "BND_PROVINCE_A1", "BND_DISTRICT_A1", "BND_POST_A1_1"));
    }

    @Test
    void otherHierarchyTypesAreIgnored() {
        assertThat(SCOPE.paths(TestScopes.of("tenant.a", "CTX-A", 2, "BND_PROVINCE_A0"), List.of("BND_DISTRICT_A1", "BND_POST_A1_1")))
                .isEmpty();
        assertThat(SCOPE.paths(TestScopes.of("tenant.a", "CTX-A", 3, "BND_DISTRICT_A1"), List.of("BND_HEALTH_ZONE_1")))
                .isEmpty();
        assertThat(SCOPE.paths(TestScopes.of("tenant.a", "CTX-A", 1, "BND_COUNTRY_A"), List.of("BND_POST_A1_1")))
                .containsEntry("BND_POST_A1_1", List.of("BND_COUNTRY_A", "BND_PROVINCE_A1", "BND_DISTRICT_A1", "BND_POST_A1_1"));
    }

    @Test
    void tableAndColumnNamesMustBeIdentifiers() {
        assertThatThrownBy(() -> new StaffTableScope(STORE, CONFIG, "project_staff_entity", "user_id OR 1=1", "project_entity",
                "dm_campaign_hierarchy", ""))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("not a table or column name");
    }

    @Test
    void fixtureEntriesAreValidated() {
        assertThatThrownBy(() -> scope("src/test/resources/fixtures/role-mapping-minimal.json"))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("report.scope.assignment-fixture-file");
    }
}
