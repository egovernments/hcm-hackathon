package org.egov.hcm.report.core.query;

import static org.assertj.core.api.Assertions.assertThat;
import static org.egov.hcm.report.core.query.QueryFixture.BUILDER;
import static org.egov.hcm.report.core.query.QueryFixture.CONFIG;
import static org.egov.hcm.report.core.query.QueryFixture.DISTRICT_A1;
import static org.egov.hcm.report.core.query.QueryFixture.NATIONAL;
import static org.egov.hcm.report.core.query.QueryFixture.count;
import static org.egov.hcm.report.core.query.QueryFixture.resolve;
import static org.egov.hcm.report.core.query.QueryFixture.rows;
import static org.egov.hcm.report.core.query.QueryFixture.run;
import static org.egov.hcm.report.core.query.QueryFixture.spec;
import static org.egov.hcm.report.core.query.QueryFixture.values;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.egov.hcm.report.core.config.TemplateCatalog.Measure;
import org.egov.hcm.report.core.config.TemplateCatalog.MeasureOp;
import org.egov.hcm.report.core.config.TemplateCatalog.Operand;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.core.spec.ResolvedSheet;
import org.egov.hcm.report.core.spec.ResolvedSpec;
import org.egov.hcm.report.core.spec.SpecColumn;
import org.junit.jupiter.api.Test;

class AggregateQueryTests {

    @Test
    void reconciliationGroupsOneLevelBelowTheScopeAndSortsOnTheMeasure() {
        List<Map<String, Object>> rows = rows(DISTRICT_A1, spec("templateCode", "STOCK_RECONCILIATION"));
        assertThat(values(rows, "boundary@ADMINISTRATIVE_POST")).containsExactly("BND_POST_A1_1", "BND_POST_A1_2");
        assertThat(values(rows, "holder_name")).containsExactly("Synthetic Facility One", "Synthetic Staff Two");
        assertThat(values(rows, "in_hand")).containsExactly(33L, 49L);
        assertThat(count(DISTRICT_A1, spec("templateCode", "STOCK_RECONCILIATION"))).isEqualTo(2);
    }

    @Test
    void theTotalsOfNewerRecordsCountBothEndsOfADispatch() {
        assertThat(balances(QueryFixture.DISTRICT_A1)).containsExactlyInAnyOrder(
                "Synthetic Facility One 100 60 5 10 2 3 33", "Synthetic Staff Two 50 0 0 0 1 0 49");
    }

    @Test
    void olderRecordsWithoutAnEntryTypeCountForTheHolderWhoMadeThem() {
        assertThat(balances(QueryFixture.scope("NATIONAL_SUPERVISOR", "CTX-OLD", 1, "BND_COUNTRY_A"))).containsExactlyInAnyOrder(
                "Older Depot 100 40 5 0 5 0 60", "Older Facility 35 0 0 0 0 0 35");
        assertThat(balances(QueryFixture.scope("DISTRICT_SUPERVISOR", "CTX-OLD", 3, "BND_DISTRICT_A2"))).isEmpty();
    }

    private static List<String> balances(ResolvedScope scope) {
        List<String> figures = List.of("holder_name", "received", "issued", "returned_in", "returned_out", "lost", "in_transit", "in_hand");
        return rows(scope, spec("templateCode", "STOCK_RECONCILIATION")).stream()
                .map(row -> figures.stream().map(key -> String.valueOf(row.get(key))).collect(java.util.stream.Collectors.joining(" "))).toList();
    }

    @Test
    void boundaryLevelDecidesTheGroupingAndOnlyRowsInScopeAreAdded() {
        Map<String, Object> byDistrict = spec("templateCode", "STOCK_RECONCILIATION",
                "filters", Map.of("boundary_level", Map.of("values", List.of("DISTRICT"))),
                "sheets", List.of(Map.of("key", "reconciliation", "columns", List.of("boundary", "received", "in_hand"))));
        List<Map<String, Object>> rows = rows(NATIONAL, byDistrict);
        assertThat(values(rows, "boundary@DISTRICT")).containsExactly("BND_DISTRICT_A2", "BND_DISTRICT_A1");
        assertThat(values(rows, "received")).containsExactly(10L, 150L);
        assertThat(values(rows, "in_hand")).containsExactly(-10L, 82L);
        assertThat(values(rows(DISTRICT_A1, byDistrict), "received")).containsExactly(150L);
    }

    @Test
    void aConditionColumnThatIsNotSelectedIsReadAndGrouped() {
        Map<String, Object> holders = spec("templateCode", "STOCK_RECONCILIATION",
                "sheets", List.of(Map.of("key", "reconciliation", "columns", List.of("holder_name", "received"))));
        List<Map<String, Object>> rows = rows(NATIONAL, holders);
        assertThat(rows).extracting(row -> row.get("holder_name") + "/" + row.get("holder_type") + "/" + row.get("received"))
                .containsExactlyInAnyOrder("Synthetic Depot/WAREHOUSE/10", "Synthetic Facility One/Health Facility/100",
                        "Synthetic Staff Two/STAFF/50");
    }

    @Test
    void ratioByZeroIsEmptyAndScaleIsApplied() {
        ResolvedSpec spec = resolve(NATIONAL, spec("templateCode", "STOCK_RECONCILIATION",
                "sheets", List.of(Map.of("key", "reconciliation", "columns", List.of("holder_name", "holder_type")))));
        ResolvedSheet sheet = spec.sheets().getFirst();
        List<SpecColumn> columns = new ArrayList<>(sheet.columns());
        columns.add(new SpecColumn("coverage_pct", CONFIG.column("coverage_pct").orElseThrow(), null,
                new Measure("coverage_pct", MeasureOp.RATIO, List.of(new Operand(List.of("received"), null),
                        new Operand(List.of("issued"), null)), new BigDecimal(100)), null));
        ResolvedSheet withRatio = new ResolvedSheet(sheet.key(), sheet.nameCode(), sheet.layout(), columns, sheet.groupBy(),
                null, null, List.of(), sheet.filters(), sheet.boundaryLevel(), null, null);
        List<Map<String, Object>> rows = run(spec, BUILDER.rows(spec, withRatio, null));
        Map<Object, Object> byHolder = new java.util.HashMap<>();
        rows.forEach(row -> byHolder.put(row.get("holder_name"), row.get("coverage_pct")));
        assertThat((Double) byHolder.get("Synthetic Facility One")).isCloseTo(166.666, org.assertj.core.data.Offset.offset(0.01));
        assertThat(byHolder.get("Synthetic Depot")).isEqualTo(50.0);
        assertThat(byHolder).containsEntry("Synthetic Staff Two", null);
    }

    @Test
    void aTotalSourceIsKeptAsItIsInAnAggregate() {
        List<Map<String, Object>> rows = rows(QueryFixture.scope("NATIONAL_SUPERVISOR", "CTX-B", 1, "BND_COUNTRY_A"),
                spec("templateCode", "ITN_BEDNETS_BY_HEALTH_FACILITY_WITH_SUMMARY"));
        assertThat(rows).filteredOn(row -> "BND_PROVINCE_A1".equals(row.get("boundary@PROVINCE"))).singleElement().satisfies(row -> {
            assertThat(row).containsEntry("boundary@PROVINCE", "BND_PROVINCE_A1").containsEntry("total_bednets_delivered", 3L);
            assertThat(row.get("total_assigned_bednet_codes")).isNull();
        });
    }
}
