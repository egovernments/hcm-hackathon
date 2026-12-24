package org.egov.hcm.report.core.query;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.egov.hcm.report.core.query.QueryFixture.CONFIG;
import static org.egov.hcm.report.core.query.QueryFixture.rows;
import static org.egov.hcm.report.core.query.QueryFixture.spec;

import java.util.List;
import java.util.Map;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.core.scope.TestScopes;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.junit.jupiter.api.Test;

class CoverageBuilderTests {

    static final ResolvedScope NORTH = scope("north", "n0", "NATIONAL_SUPERVISOR", 1, "N_LAND");
    static final ResolvedScope NORTH_D1 = scope("north", "n0", "DISTRICT_SUPERVISOR", 3, "N_D1");
    static final ResolvedScope SOUTH = scope("south", "s0", "NATIONAL_SUPERVISOR", 1, "S_LAND");

    static ResolvedScope scope(String tenant, String campaign, String role, int level, String code) {
        return TestScopes.of(tenant, campaign, CONFIG.role(role).orElseThrow(), null, level, code);
    }

    static Map<String, Object> coverage(Map<String, Object> filters, Object... more) {
        Map<String, Object> spec = spec(more);
        spec.put("templateCode", "COVERAGE_BY_BOUNDARY");
        spec.put("filters", filters);
        return spec;
    }

    static Map<String, Object> level(String level) {
        return Map.of("boundary_level", Map.of("values", List.of(level)));
    }

    static List<String> lines(ResolvedScope scope, Map<String, Object> spec, String level) {
        return rows(scope, spec).stream().map(row -> row.get("boundary@" + level) + " c" + row.get("cycle") + " "
                + row.get("target") + " " + row.get("reached") + " " + percent(row.get("coverage_pct")) + " " + row.get("gap"))
                .toList();
    }

    static String percent(Object value) {
        return value == null ? "-" : "%.2f".formatted(((Number) value).doubleValue());
    }

    @Test
    void districtUserSeesOnlyTheirPostsByCycle() {
        assertThat(lines(NORTH_D1, coverage(Map.of()), "ADMINISTRATIVE_POST")).containsExactly(
                "N_A12 c2 8 0 0.00 8",
                "N_A11 c2 12 6 50.00 6",
                "N_A12 c1 8 4 50.00 4",
                "N_A11 c1 12 9 75.00 3");
        assertThat(lines(NORTH_D1, coverage(level("DISTRICT")), "DISTRICT")).containsExactly(
                "N_D1 c2 20 6 30.00 14",
                "N_D1 c1 20 13 65.00 7");
    }

    @Test
    void deliveriesAreAddedUpToTheChosenLevel() {
        assertThat(lines(NORTH, coverage(Map.of()), "PROVINCE")).containsExactly(
                "N_P1 c2 30 6 20.00 24",
                "N_P1 c1 30 23 76.67 7");
        assertThat(lines(NORTH, coverage(level("DISTRICT")), "DISTRICT")).containsExactly(
                "N_D2 c2 10 0 0.00 10",
                "N_D1 c2 20 6 30.00 14",
                "N_D1 c1 20 13 65.00 7",
                "N_D2 c1 10 10 100.00 0");
        assertThat(lines(NORTH, coverage(level("COUNTRY")), "COUNTRY")).containsExactlyInAnyOrder(
                "N_LAND c1 0 23 - -23",
                "N_LAND c2 0 6 - -6");
        assertThat(lines(NORTH, coverage(level("LOCALITY")), "LOCALITY")).isEmpty();
    }

    @Test
    void theChangeComparesACycleWithTheOneBeforeInTheSameArea() {
        assertThat(changes(NORTH, coverage(level("DISTRICT"), "sheets", List.of(changeSheet(Map.of())))))
                .containsExactlyInAnyOrder("N_D1 c1 -", "N_D1 c2 -35.00", "N_D2 c1 -", "N_D2 c2 -100.00");
        assertThat(changes(NORTH, coverage(level("DISTRICT"), "sheets", List.of(changeSheet(
                Map.of("rowFilter", Map.of("column", "coverage_change", "op", "LT", "value", -50)))))))
                .containsExactly("N_D2 c2 -100.00");
        assertThat(changes(NORTH, coverage(Map.of("boundary_level", Map.of("values", List.of("DISTRICT")),
                "cycle", Map.of("values", List.of(2))), "sheets", List.of(changeSheet(Map.of())))))
                .containsExactlyInAnyOrder("N_D1 c2 -", "N_D2 c2 -");
    }

    @Test
    void theChangeNeedsTheCycleColumn() {
        assertThatThrownBy(() -> rows(NORTH, coverage(Map.of("cycle", Map.of("values", List.of(2))), "sheets",
                List.of(Map.of("key", "coverage", "columns", List.of("boundary", "coverage_change"))))))
                .isInstanceOfSatisfying(ReportException.class, e -> assertThat(e.code()).isEqualTo(ErrorCode.INVALID_SPEC));
    }

    private static Map<String, Object> changeSheet(Map<String, Object> more) {
        Map<String, Object> sheet = new java.util.HashMap<>(more);
        sheet.put("key", "coverage");
        sheet.put("columns", List.of("coverage_change", "boundary", "cycle"));
        return sheet;
    }

    private static List<String> changes(ResolvedScope scope, Map<String, Object> spec) {
        return rows(scope, spec).stream().map(row -> row.get("boundary@DISTRICT") + " c" + row.get("cycle") + " "
                + percent(row.get("coverage_change"))).toList();
    }

    @Test
    void anotherTenantWithFewerLevelsWorksAndSeesNothingOfTheFirst() {
        assertThat(lines(SOUTH, coverage(Map.of()), "PROVINCE")).containsExactly(
                "S_P2 c1 4 0 0.00 4",
                "S_P1 c1 5 2 40.00 3");
        assertThat(rows(scope("south", "n0", "NATIONAL_SUPERVISOR", 1, "N_LAND"), coverage(Map.of()))).isEmpty();
        assertThat(rows(scope("north", "n0", "NATIONAL_SUPERVISOR", 1, "S_LAND"), coverage(Map.of()))).isEmpty();
    }

    @Test
    void aCampaignWithoutDeliveriesShowsAChosenCycleOnly() {
        ResolvedScope idle = scope("north", "ne0", "NATIONAL_SUPERVISOR", 1, "N_LAND");
        assertThat(rows(idle, coverage(level("COUNTRY")))).isEmpty();
        assertThat(lines(NORTH_D1, coverage(Map.of("cycle", Map.of("values", List.of(7)))), "ADMINISTRATIVE_POST"))
                .containsExactly("N_A11 c7 12 0 0.00 12", "N_A12 c7 8 0 0.00 8");
    }

    @Test
    void dateRangeCountsByTheFirstVisitDayAndKeepsEveryCycle() {
        Map<String, Object> january = Map.of("date_range", Map.of("from", "2026-01-02", "to", "2026-01-02"));
        assertThat(lines(NORTH_D1, coverage(january), "ADMINISTRATIVE_POST")).containsExactly(
                "N_A11 c2 12 0 0.00 12",
                "N_A12 c2 8 0 0.00 8",
                "N_A12 c1 8 4 50.00 4",
                "N_A11 c1 12 9 75.00 3");
        assertThat(lines(NORTH_D1, coverage(Map.of("date_range", january.get("date_range"), "cycle", Map.of("values", List.of(1))),
                "timezone", "America/New_York"), "ADMINISTRATIVE_POST")).containsExactly(
                "N_A12 c1 8 4 50.00 4",
                "N_A11 c1 12 9 75.00 3");
    }

    @Test
    void withoutTheCycleColumnExactlyOneCycleIsNeeded() {
        Object sheets = List.of(Map.of("key", "coverage", "columns", List.of("boundary", "target", "reached")));
        assertThatThrownBy(() -> rows(NORTH_D1, coverage(Map.of(), "sheets", sheets))).isInstanceOfSatisfying(ReportException.class,
                e -> assertThat(e.code()).isEqualTo(ErrorCode.INVALID_SPEC));
        assertThat(rows(NORTH_D1, coverage(Map.of("cycle", Map.of("values", List.of(2))), "sheets", sheets)))
                .extracting(r -> r.get("boundary@ADMINISTRATIVE_POST") + " " + r.get("target") + " " + r.get("reached"))
                .containsExactlyInAnyOrder("N_A11 12 6", "N_A12 8 0");
    }

    @Test
    void quantityAddsUpTheResourcesOfTheCountedDeliveries() {
        assertThat(rows(NORTH, coverage(Map.of()))).extracting(row -> "c" + row.get("cycle") + " " + row.get("quantity"))
                .containsExactly("c2 12", "c1 49");
    }

    @Test
    void rowsWithoutAreasTakeThemFromTheirProjectAndStayInScope() {
        Map<String, Object> children = spec("templateCode", "BENEFICIARY_LIST", "sheets", List.of(Map.of("key", "data",
                "columns", List.of("boundary", "beneficiary_id"))));
        assertThat(rows(NORTH_D1, children)).isNotEmpty()
                .allSatisfy(row -> assertThat(row.get("boundary@ADMINISTRATIVE_POST")).isIn("N_A11", "N_A12"));
        assertThat(rows(NORTH, children)).hasSizeGreaterThan(rows(NORTH_D1, children).size())
                .extracting(row -> row.get("boundary@ADMINISTRATIVE_POST")).contains("N_A21");
        assertThat(rows(scope("north", "m0", "NATIONAL_SUPERVISOR", 1, "N_LAND"), children)).isEmpty();
        assertThat(rows(SOUTH, children)).hasSize(2);
    }

    @Test
    void platformProjectTypesAreReadAsCampaignTypes() {
        assertThat(List.of("MR-DN", "LLIN", "AZT", "SMC", "TYPE-A")).extracting(CONFIG::campaignType)
                .containsExactly("SMC", "ITN", "AZM", "SMC", "TYPE-A");
    }

    @Test
    void rowsWithNeitherAreaNorProjectAreSeenFromTheTopOnly() {
        Map<String, Object> stock = spec("templateCode", "STOCK_RECONCILIATION", "sheets", List.of(Map.of("key", "reconciliation",
                "columns", List.of("holder_name", "received"))));
        assertThat(rows(SOUTH, stock)).extracting(row -> row.get("holder_name")).containsExactly("Store S");
        assertThat(rows(scope("south", "s0", "DISTRICT_SUPERVISOR", 2, "S_P1"), stock)).isEmpty();
    }
}
