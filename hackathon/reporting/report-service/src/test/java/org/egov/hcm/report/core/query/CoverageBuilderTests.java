package org.egov.hcm.report.core.query;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.egov.hcm.report.core.query.QueryFixture.DISTRICT_A1;
import static org.egov.hcm.report.core.query.QueryFixture.DISTRICT_A2;
import static org.egov.hcm.report.core.query.QueryFixture.NATIONAL;
import static org.egov.hcm.report.core.query.QueryFixture.rows;
import static org.egov.hcm.report.core.query.QueryFixture.spec;

import java.util.List;
import java.util.Map;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.junit.jupiter.api.Test;

class CoverageBuilderTests {

    static List<String> lines(ResolvedScope scope, Map<String, Object> spec, String level) {
        return rows(scope, spec).stream().map(row -> row.get("boundary@" + level) + " c" + row.get("cycle") + " "
                + row.get("target") + " " + row.get("reached") + " " + percent(row.get("coverage_pct")) + " " + row.get("gap"))
                .toList();
    }

    static String percent(Object value) {
        return value == null ? "-" : "%.2f".formatted(((Number) value).doubleValue());
    }

    @Test
    void districtUserSeesCoverageByChildBoundaryAndCycle() {
        assertThat(lines(DISTRICT_A1, spec("templateCode", "COVERAGE_BY_BOUNDARY"), "ADMINISTRATIVE_POST")).containsExactly(
                "BND_POST_A1_1 c2 10 1 10.00 9",
                "BND_POST_A1_1 c1 10 2 20.00 8",
                "BND_POST_A1_2 c1 0 1 - -1",
                "BND_POST_A1_2 c2 0 0 - 0");
        assertThat(lines(DISTRICT_A2, spec("templateCode", "COVERAGE_BY_BOUNDARY"), "ADMINISTRATIVE_POST"))
                .containsExactly("BND_POST_A2_1 c1 20 1 5.00 19");
    }

    @Test
    void nationalUserSeesProvincesAndCanChooseTheLevel() {
        assertThat(lines(NATIONAL, spec("templateCode", "COVERAGE_BY_BOUNDARY"), "PROVINCE")).containsExactly(
                "BND_PROVINCE_A2 c2 5 0 0.00 5",
                "BND_PROVINCE_A1 c2 30 1 3.33 29",
                "BND_PROVINCE_A1 c1 30 4 13.33 26",
                "BND_PROVINCE_A2 c1 5 1 20.00 4");
        assertThat(lines(NATIONAL, spec("templateCode", "COVERAGE_BY_BOUNDARY",
                "filters", Map.of("boundary_level", Map.of("values", List.of("DISTRICT")))), "DISTRICT")).containsExactly(
                "BND_DISTRICT_A2 c2 20 0 0.00 20",
                "BND_DISTRICT_A3 c2 5 0 0.00 5",
                "BND_DISTRICT_A2 c1 20 1 5.00 19",
                "BND_DISTRICT_A1 c2 10 1 10.00 9",
                "BND_DISTRICT_A3 c1 5 1 20.00 4",
                "BND_DISTRICT_A1 c1 10 3 30.00 7");
    }

    @Test
    void dateAndCycleFiltersApplyToTheChildrenReached() {
        assertThat(lines(DISTRICT_A1, spec("templateCode", "COVERAGE_BY_BOUNDARY", "filters",
                Map.of("date_range", Map.of("from", "2026-03-02", "to", "2026-03-02"), "cycle", Map.of("values", List.of(1)))),
                "ADMINISTRATIVE_POST")).containsExactly(
                "BND_POST_A1_1 c1 10 1 10.00 9",
                "BND_POST_A1_2 c1 0 1 - -1");
    }

    @Test
    void withoutTheCycleColumnExactlyOneCycleIsNeeded() {
        Map<String, Object> noCycle = spec("templateCode", "COVERAGE_BY_BOUNDARY",
                "sheets", List.of(Map.of("key", "coverage", "columns", List.of("boundary", "target", "reached"))));
        assertThatThrownBy(() -> rows(DISTRICT_A1, noCycle)).isInstanceOfSatisfying(ReportException.class,
                e -> assertThat(e.code()).isEqualTo(ErrorCode.INVALID_SPEC));
        Map<String, Object> second = spec("templateCode", "COVERAGE_BY_BOUNDARY",
                "filters", Map.of("cycle", Map.of("values", List.of(2))),
                "sheets", List.of(Map.of("key", "coverage", "columns", List.of("boundary", "target", "reached"))));
        assertThat(rows(DISTRICT_A1, second)).extracting(r -> r.get("boundary@ADMINISTRATIVE_POST") + " " + r.get("target")
                + " " + r.get("reached")).containsExactly("BND_POST_A1_1 10 1", "BND_POST_A1_2 0 0");
    }
}
