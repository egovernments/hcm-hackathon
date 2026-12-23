package org.egov.hcm.report.core.query;

import static org.assertj.core.api.Assertions.assertThat;
import static org.egov.hcm.report.core.query.QueryFixture.rows;
import static org.egov.hcm.report.core.query.QueryFixture.scope;
import static org.egov.hcm.report.core.query.QueryFixture.spec;

import java.util.List;
import java.util.Map;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.junit.jupiter.api.Test;

class HouseholdCoverageBuilderTests {

    static final ResolvedScope NATIONAL_ITN = scope("NATIONAL_SUPERVISOR", "CTX-B", 1, "BND_COUNTRY_A");
    static final ResolvedScope DISTRICT_B1 = scope("DISTRICT_SUPERVISOR", "CTX-B", 3, "BND_DISTRICT_B1");
    static final String CODE = "ITN_DISTRIBUTION_COVERAGE_BY_SITE";

    static List<String> lines(ResolvedScope scope, Map<String, Object> spec, String level) {
        return rows(scope, spec).stream().map(row -> row.get("boundary@" + level) + " " + row.get("household_registered") + "/"
                + row.get("population_registered") + "/" + row.get("bednets_assigned") + " " + row.get("household_distributed")
                + "/" + row.get("population_distributed") + "/" + row.get("bednets_distributed") + " "
                + row.get("pct_household_distributed") + "/" + row.get("pct_population_distributed") + "/"
                + row.get("pct_bednet_distributed")).toList();
    }

    @Test
    void registeredAndDistributedHouseholdsPerArea() {
        assertThat(lines(NATIONAL_ITN, spec("templateCode", CODE), "PROVINCE")).containsExactly(
                "BND_PROVINCE_A1 2/8/5 1/3/3 50.0/37.5/60.0",
                "BND_PROVINCE_B1 1/2/1 1/2/1 100.0/100.0/100.0");
    }

    @Test
    void aDistrictUserSeesOnlyItsDistrict() {
        assertThat(lines(DISTRICT_B1, spec("templateCode", CODE), "ADMINISTRATIVE_POST"))
                .containsExactly("BND_POST_B1_1 1/2/1 1/2/1 100.0/100.0/100.0");
    }

    @Test
    void theDateRangeAppliesToEachSideItsOwnDate() {
        assertThat(lines(NATIONAL_ITN, spec("templateCode", CODE,
                "filters", Map.of("date_range", Map.of("from", "2026-03-01", "to", "2026-03-03"))), "PROVINCE")).containsExactly(
                "BND_PROVINCE_A1 1/3/2 0/0/0 0.0/0.0/0.0",
                "BND_PROVINCE_B1 1/2/1 0/0/0 0.0/0.0/0.0");
    }
}
