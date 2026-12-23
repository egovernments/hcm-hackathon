package org.egov.hcm.report.core.query;

import static org.assertj.core.api.Assertions.assertThat;
import static org.egov.hcm.report.core.query.QueryFixture.BUILDER;
import static org.egov.hcm.report.core.query.QueryFixture.CONFIG;
import static org.egov.hcm.report.core.query.QueryFixture.JSON;
import static org.egov.hcm.report.core.query.QueryFixture.SPECS;
import static org.egov.hcm.report.core.query.QueryFixture.STORE;
import static org.egov.hcm.report.core.query.QueryFixture.resolve;
import static org.egov.hcm.report.core.query.QueryFixture.spec;

import java.util.Map;
import java.util.stream.Stream;
import org.egov.hcm.report.core.config.TemplateCatalog.Template;
import org.egov.hcm.report.core.query.QueryBuilder.Slice;
import org.egov.hcm.report.core.query.QueryBuilder.Window;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.core.scope.TestScopes;
import org.egov.hcm.report.core.spec.ResolvedSheet;
import org.egov.hcm.report.core.spec.ResolvedSpec;
import org.egov.hcm.report.model.ReportSpec;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;

class EveryTemplateTests {

    static final ReportQueries QUERIES = new ReportQueries(BUILDER, STORE);

    static Stream<Arguments> enabledTemplatesAndRoles() {
        return CONFIG.templates().stream().filter(Template::enabled)
                .flatMap(t -> Stream.of("NATIONAL_SUPERVISOR", "DISTRICT_SUPERVISOR").map(role -> Arguments.of(t.code(), role)));
    }

    @ParameterizedTest
    @MethodSource("enabledTemplatesAndRoles")
    void everyEnabledTemplateResolvesBuildsAndRunsOnTheSyntheticSchema(String code, String role) {
        boolean district = role.startsWith("DISTRICT");
        ResolvedScope scope = TestScopes.of("tenant.a", "CTX-A", CONFIG.role(role).orElseThrow(), null,
                district ? 3 : 1, district ? "BND_DISTRICT_A1" : "BND_COUNTRY_A");
        Map<String, Object> request = code.equals("ITN_HOUSEHOLD_DISTRIBUTION_BY_DISTRICT")
                ? spec("templateCode", code, "boundaryCodes", java.util.List.of("BND_DISTRICT_A1"))
                : spec("templateCode", code);
        ResolvedSpec spec = resolve(scope, request);
        ResolvedSpec stored = SPECS.resolve(JSON.readValue(JSON.writeValueAsString(spec.toSpec()), ReportSpec.class), scope);
        assertThat(stored.filters()).isEqualTo(spec.filters());
        assertThat(stored.sheets()).hasSameSizeAs(spec.sheets());
        for (ResolvedSheet sheet : spec.sheets()) {
            for (Slice slice : QUERIES.slices(spec, sheet)) {
                Query rows = BUILDER.rows(spec, sheet, slice, new Window(0, 1000));
                assertThat(rows.sql()).doesNotContain("--", "/*", "#");
                Query again = BUILDER.rows(stored, stored.sheet(sheet.key()).orElseThrow(), slice, new Window(0, 1000));
                assertThat(again.sql()).isEqualTo(rows.sql());
                assertThat(again.params()).isEqualTo(rows.params());
                assertThat(STORE.list(spec.scope(), rows.sql(), rows.params())).isNotNull();
                Query count = BUILDER.count(spec, sheet, slice);
                assertThat(STORE.list(spec.scope(), count.sql(), count.params())).hasSize(1);
            }
        }
    }
}
