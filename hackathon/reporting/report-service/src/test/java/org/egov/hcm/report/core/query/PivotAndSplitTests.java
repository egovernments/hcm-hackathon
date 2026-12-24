package org.egov.hcm.report.core.query;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.egov.hcm.report.core.query.QueryFixture.BUILDER;
import static org.egov.hcm.report.core.query.QueryFixture.DISTRICT_A1;
import static org.egov.hcm.report.core.query.QueryFixture.NATIONAL;
import static org.egov.hcm.report.core.query.QueryFixture.STORE;
import static org.egov.hcm.report.core.query.QueryFixture.resolve;
import static org.egov.hcm.report.core.query.QueryFixture.run;
import static org.egov.hcm.report.core.query.QueryFixture.spec;
import static org.egov.hcm.report.core.query.QueryFixture.values;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import org.egov.hcm.report.core.query.QueryBuilder.Slice;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.core.spec.ResolvedSheet;
import org.egov.hcm.report.core.spec.ResolvedSpec;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.junit.jupiter.api.Test;

class PivotAndSplitTests {

    static final ReportQueries QUERIES = new ReportQueries(BUILDER, STORE);

    record Part(Slice slice, Query query, List<Map<String, Object>> rows) {
    }

    static List<Part> parts(ResolvedScope scope, Map<String, Object> request) {
        ResolvedSpec spec = resolve(scope, request);
        ResolvedSheet sheet = spec.sheets().getFirst();
        return QUERIES.slices(spec, sheet).stream().map(slice -> {
            Query query = BUILDER.rows(spec, sheet, slice, null);
            return new Part(slice, query, run(spec, query));
        }).toList();
    }

    static List<String> codes(Query query) {
        return query.columns().stream().filter(c -> !c.hidden())
                .map(c -> c.repeatValue() == null ? c.code() : c.code() + "@" + c.repeatValue()).toList();
    }

    @Test
    void cohortSplitsByChildBoundaryAndRepeatsAdjacentCycleColumnsTogether() {
        List<Part> parts = parts(DISTRICT_A1, spec("templateCode", "BENEFICIARY_COHORT", "sheets", List.of(Map.of("key", "cohort",
                "columns", List.of("project_beneficiary_reference_id", "boundary", "beneficiary_name", "cycle_n_date",
                        "cycle_n_quantity_administered", "cycle_n_not_administered_reason", "referred")))));
        assertThat(parts).extracting(p -> p.slice().splitValue()).containsExactly("BND_POST_A1_1", "BND_POST_A1_2");
        assertThat(parts.getFirst().slice().pivotValues()).containsExactly(1L, 2L);
        assertThat(codes(parts.getFirst().query())).containsExactly("project_beneficiary_reference_id",
                "boundary@DISTRICT", "boundary@ADMINISTRATIVE_POST", "boundary@LOCALITY", "boundary@VILLAGE", "beneficiary_name",
                "cycle_n_date@1", "cycle_n_quantity_administered@1", "cycle_n_not_administered_reason@1",
                "cycle_n_date@2", "cycle_n_quantity_administered@2", "cycle_n_not_administered_reason@2", "referred");
        assertThat(parts.getFirst().rows()).singleElement().satisfies(row -> {
            assertThat(row).containsEntry("project_beneficiary_reference_id", "PB-1")
                    .containsEntry("beneficiary_name", "Synthetic Child Latest")
                    .containsEntry("cycle_n_date@1", LocalDate.of(2026, 3, 2))
                    .containsEntry("cycle_n_date@2", LocalDate.of(2026, 4, 2))
                    .containsEntry("cycle_n_quantity_administered@2", 1L);
            assertThat(row.get("cycle_n_not_administered_reason@1")).isNull();
        });
        assertThat(values(parts.get(1).rows(), "project_beneficiary_reference_id")).containsExactly("PB-2");
    }

    @Test
    void aCycleFilterFixesThePivotValues() {
        List<Part> parts = parts(DISTRICT_A1, spec("templateCode", "BENEFICIARY_COHORT",
                "filters", Map.of("cycle", Map.of("values", List.of(2)))));
        assertThat(parts).singleElement().satisfies(part -> {
            assertThat(part.slice().pivotValues()).containsExactly(2L);
            assertThat(values(part.rows(), "project_beneficiary_reference_id")).containsExactly("PB-1");
        });
    }

    @Test
    void userPerformanceRepeatsPerCampaignDayAndTotalsAllDays() {
        List<Part> parts = parts(NATIONAL, spec("templateCode", "USER_PERFORMANCE", "sheets", List.of(Map.of("key", "data",
                "columns", List.of("username", "day_n", "total")))));
        assertThat(parts).singleElement().satisfies(part -> {
            assertThat(codes(part.query())).containsExactly("username", "day_n@2026-03-02", "day_n@2026-03-03", "total");
            assertThat(part.rows()).extracting(r -> r.get("username") + " " + r.get("day_n@2026-03-02") + " "
                    + r.get("day_n@2026-03-03") + " " + r.get("total"))
                    .containsExactlyInAnyOrder("user-a1 7 4 11", "user-a2 0 7 7");
        });
        List<Part> district = parts(DISTRICT_A1, spec("templateCode", "USER_PERFORMANCE"));
        assertThat(district.getFirst().rows()).singleElement()
                .satisfies(row -> assertThat(row.get("username") + " " + row.get("total")).isEqualTo("user-a1 11"));
    }

    @Test
    void aListSplitsByAColumnUnderScope() {
        List<Part> parts = parts(DISTRICT_A1, spec("templateCode", "STOCK_MOVEMENTS",
                "sheets", List.of(Map.of("key", "data", "splitBy", "product_name"))));
        assertThat(parts).extracting(p -> p.slice().splitValue()).containsExactly("PRODUCT_X", "PRODUCT_Y");
        assertThat(parts).extracting(part -> part.rows().size()).containsExactly(10, 1);
        assertThat(parts.getFirst().rows().getFirst()).containsEntry("product_name", "PRODUCT_X");
    }

    @Test
    void aSplitIntoMoreValuesThanAllowedIsRefused() {
        ReportQueries capped = new ReportQueries(new QueryBuilder(QueryFixture.CONFIG, new QueryProperties(
                Map.of("unifyhack_workspace", "default", "analytics", "default"), QueryFixture.TABLES, 1, QueryFixture.COVERAGE), QueryFixture.TREE, QueryFixture.CLOCK), STORE);
        ResolvedSpec spec = resolve(DISTRICT_A1, spec("templateCode", "STOCK_MOVEMENTS",
                "sheets", List.of(Map.of("key", "data", "splitBy", "product_name"))));
        assertThatThrownBy(() -> capped.slices(spec, spec.sheets().getFirst()))
                .isInstanceOfSatisfying(ReportException.class, e -> assertThat(e.code()).isEqualTo(ErrorCode.INVALID_SPEC));
    }
}
