package org.egov.hcm.report.adapter.projecttree;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.time.LocalDate;
import java.util.List;
import org.egov.hcm.report.AnalyticsTestStore;
import org.egov.hcm.report.TestPlatformDb;
import org.egov.hcm.report.adapter.configfile.ConfigFileAdapter;
import org.egov.hcm.report.core.scope.TestScopes;
import org.egov.hcm.report.port.ScopePort.Campaign;
import org.egov.hcm.report.port.ScopePort.Context;
import org.junit.jupiter.api.Test;

class ProjectTreeScopeTests {

    private static final Campaign NORTH = new Campaign("n0", "REF-n0", "North round campaign", "TYPE-A", LocalDate.of(2026, 1, 1), LocalDate.of(2026, 1, 31));
    private static final Campaign NORTH_SMALL = new Campaign("m0", "REF-m0", "North small campaign", "TYPE-B", LocalDate.of(2026, 1, 1), null);
    private static final Campaign NORTH_IDLE = new Campaign("ne0", "REF-ne0", "Campaign without deliveries", "TYPE-A", LocalDate.of(2026, 1, 1), LocalDate.of(2026, 1, 31));
    private static final ProjectTreeScope SCOPE = new ProjectTreeScope(TestPlatformDb.directory(TestPlatformDb.url()),
            AnalyticsTestStore.store(Duration.ofSeconds(10), 100),
            new ConfigFileAdapter("../../hcm_report_templates.json", "config/role-mapping.json", "config/limits.json",
                    "config/boundary-hierarchy.json"),
            new ProjectTree(new ProjectTree.Tables("rpt_project", "rpt_project_address")));

    @Test
    void aTopLevelJurisdictionCoversEveryLoadedCampaignWhateverItsCode() {
        List<Context> all = List.of(new Context(NORTH, List.of(List.of("N_LAND"))), new Context(NORTH_SMALL, List.of(List.of("M_LAND"))),
                new Context(NORTH_IDLE, List.of(List.of("N_LAND"))));
        assertThat(SCOPE.contexts("north", TestPlatformDb.TOP_USER)).isEqualTo(all);
        assertThat(SCOPE.contexts("north", TestPlatformDb.TOP_FACILITY_USER)).isEqualTo(all);
        assertThat(SCOPE.contexts("south", TestPlatformDb.SOUTH_UNMAPPED_USER)).singleElement().satisfies(found -> {
            assertThat(found.campaign().id()).isEqualTo("s0");
            assertThat(found.roots()).containsExactly(List.of("S_LAND"));
        });
    }

    @Test
    void aLowerJurisdictionCoversTheCampaignsThatContainIt() {
        assertThat(SCOPE.contexts("north", TestPlatformDb.DISTRICT_USER))
                .containsExactly(new Context(NORTH, List.of(List.of("N_LAND", "N_P1", "N_D1"))));
        assertThat(SCOPE.contexts("north", TestPlatformDb.STATE_AND_DISTRICT_USER)).containsExactly(
                new Context(NORTH, List.of(List.of("N_LAND", "N_P1"), List.of("N_LAND", "N_P1", "N_D2"))),
                new Context(NORTH_SMALL, List.of(List.of("M_LAND", "N_P1"))));
    }

    @Test
    void noActiveEmployeeUnknownAreaOrOtherTenantCoversNothing() {
        assertThat(SCOPE.contexts("north", TestPlatformDb.INACTIVE_USER)).isEmpty();
        assertThat(SCOPE.contexts("north", TestPlatformDb.USER_WITHOUT_HRMS)).isEmpty();
        assertThat(SCOPE.contexts("north", TestPlatformDb.ELSEWHERE_USER)).isEmpty();
        assertThat(SCOPE.contexts("south", TestPlatformDb.TOP_USER)).isEmpty();
        assertThat(SCOPE.contexts("nowhere", TestPlatformDb.TOP_USER)).isEmpty();
    }

    @Test
    void scopedPathsReturnOnlyCodesInsideTheScopeSubtree() {
        assertThat(SCOPE.paths(TestScopes.of("north", "n0", 3, "N_D1"), List.of("N_A11", "N_A21", "N_P1", "S_P1")))
                .containsOnlyKeys("N_A11").containsEntry("N_A11", List.of("N_LAND", "N_P1", "N_D1", "N_A11"));
        assertThat(SCOPE.paths(TestScopes.of("south", "s0", 1, "S_LAND"), List.of("S_P2", "N_A11")))
                .containsOnlyKeys("S_P2").containsEntry("S_P2", List.of("S_LAND", "S_P2"));
        assertThat(SCOPE.paths(TestScopes.of("south", "n0", 1, "N_LAND"), List.of("N_A11"))).isEmpty();
    }
}
