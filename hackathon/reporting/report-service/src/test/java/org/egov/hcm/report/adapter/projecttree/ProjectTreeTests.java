package org.egov.hcm.report.adapter.projecttree;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.util.List;
import java.util.Map;
import org.egov.hcm.report.AnalyticsTestStore;
import org.egov.hcm.report.adapter.clickhouse.ClickHouseAnalyticsStore;
import org.egov.hcm.report.port.AnalyticsStorePort.Caller;
import org.egov.hcm.report.port.AnalyticsStorePort.Lookup;
import org.junit.jupiter.api.Test;

class ProjectTreeTests {

    private static final ProjectTree TREE = new ProjectTree(new ProjectTree.Tables("stg_project", "stg_project_address", "stg_project_task"));

    @Test
    void givesThePathOfEveryAreaOfOneCampaignInOneTenant() {
        assertThat(paths("north", "n0")).containsExactly("N_LAND", "N_LAND/N_P1", "N_LAND/N_P1/N_D1", "N_LAND/N_P1/N_D1/N_A11",
                "N_LAND/N_P1/N_D1/N_A12", "N_LAND/N_P1/N_D2", "N_LAND/N_P1/N_D2/N_A21");
        assertThat(paths("south", "s0")).containsExactly("S_LAND", "S_LAND/S_P1", "S_LAND/S_P2");
        assertThat(paths("south", "n0")).isEmpty();
    }

    private static List<String> paths(String tenant, String campaign) {
        try (ClickHouseAnalyticsStore store = AnalyticsTestStore.store(Duration.ofSeconds(10), 100)) {
            store.register(Lookup.BOUNDARY_PATHS, "SELECT arrayStringConcat(codes, '/') AS path FROM " + TREE.projects()
                    + " WHERE {user_id:String} != '' ORDER BY path");
            return store.lookup(Lookup.BOUNDARY_PATHS, new Caller(tenant, "u", campaign), Map.of()).stream()
                    .map(row -> row.get("path").toString()).toList();
        }
    }
}
