package org.egov.hcm.report.core.query;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.egov.hcm.report.AnalyticsTestStore;
import org.egov.hcm.report.TestPlatformDb;
import org.egov.hcm.report.adapter.clickhouse.ClickHouseAnalyticsStore;
import org.egov.hcm.report.adapter.configfile.ConfigFileAdapter;
import org.egov.hcm.report.adapter.projecttree.ProjectTree;
import org.egov.hcm.report.adapter.projecttree.ProjectTreeScope;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.core.scope.ScopeResolver;
import org.egov.hcm.report.core.scope.TestScopes;
import org.egov.hcm.report.core.spec.ResolvedSheet;
import org.egov.hcm.report.core.spec.ResolvedSpec;
import org.egov.hcm.report.core.spec.SpecResolver;
import org.egov.hcm.report.model.ReportSpec;
import org.egov.hcm.report.port.ConfigPort;
import tools.jackson.databind.json.JsonMapper;

final class QueryFixture {

    static final ConfigPort CONFIG = new ConfigFileAdapter("../../hcm_report_templates.json", "config/role-mapping.json",
            "config/limits.json", "config/boundary-hierarchy.json");
    static final ClickHouseAnalyticsStore STORE = AnalyticsTestStore.store(Duration.ofSeconds(20), 10_000);
    static final ProjectTree TREE = new ProjectTree(new ProjectTree.Tables("rpt_project", "rpt_project_address"));
    static final ScopeResolver SCOPES = new ScopeResolver(new ProjectTreeScope(TestPlatformDb.directory(TestPlatformDb.url()),
            STORE, CONFIG, TREE), CONFIG, Duration.ZERO, Duration.ZERO, 100, Duration.ZERO, Duration.ofSeconds(30));
    static final SpecResolver SPECS = new SpecResolver(CONFIG, SCOPES, "UTC");
    static final Map<String, String> TABLES = Map.of("individual", "unifyhack_workspace.rpt_individual",
            "coverage-targets", "unifyhack_workspace.rpt_project_target", "coverage-reached", "unifyhack_workspace.rpt_combined_child_report",
            "household-distribution", "unifyhack_workspace.rpt_household_distribution",
            "registration-cells", "unifyhack_workspace.rpt_registration_location_cells");
    static final QueryProperties.Coverage COVERAGE = new QueryProperties.Coverage(List.of("ADMINISTRATION_SUCCESS"), "INDIVIDUAL");
    static final Clock CLOCK = Clock.fixed(Instant.parse("2026-03-04T10:30:00Z"), ZoneOffset.UTC);
    static final QueryBuilder BUILDER = new QueryBuilder(CONFIG, new QueryProperties(
            Map.of("unifyhack_workspace", "default", "analytics", "default"), TABLES, 200, COVERAGE), TREE, CLOCK);
    static final JsonMapper JSON = JsonMapper.builder().build();

    static final ResolvedScope NATIONAL = scope("NATIONAL_SUPERVISOR", "CTX-A", 1, "BND_COUNTRY_A");
    static final ResolvedScope DISTRICT_A1 = scope("DISTRICT_SUPERVISOR", "CTX-A", 3, "BND_DISTRICT_A1");
    static final ResolvedScope DISTRICT_A2 = scope("DISTRICT_SUPERVISOR", "CTX-A", 3, "BND_DISTRICT_A2");

    private QueryFixture() {
    }

    static ResolvedScope scope(String role, String contextId, int level, String code) {
        return TestScopes.of("tenant.a", contextId, CONFIG.role(role).orElseThrow(), null, level, code);
    }

    static Map<String, Object> spec(Object... pairs) {
        Map<String, Object> spec = new LinkedHashMap<>();
        for (int i = 0; i < pairs.length; i += 2) {
            spec.put((String) pairs[i], pairs[i + 1]);
        }
        return spec;
    }

    static ResolvedSpec resolve(ResolvedScope scope, Map<String, Object> spec) {
        return SPECS.resolve(JSON.convertValue(spec, ReportSpec.class), scope);
    }

    static List<Map<String, Object>> run(ResolvedSpec spec, Query query) {
        List<Map<String, Object>> rows = new ArrayList<>();
        for (Map<String, Object> row : STORE.list(spec.scope(), query.sql(), query.params())) {
            Map<String, Object> named = new LinkedHashMap<>();
            for (OutputColumn column : query.columns()) {
                named.put(column.repeatValue() == null ? column.code() : column.code() + "@" + column.repeatValue(),
                        row.get(column.alias()));
            }
            rows.add(named);
        }
        return rows;
    }

    static List<Map<String, Object>> rows(ResolvedScope scope, Map<String, Object> spec) {
        ResolvedSpec resolved = resolve(scope, spec);
        ResolvedSheet sheet = resolved.sheets().getFirst();
        return run(resolved, BUILDER.rows(resolved, sheet, null));
    }

    static long count(ResolvedScope scope, Map<String, Object> spec) {
        ResolvedSpec resolved = resolve(scope, spec);
        Query query = BUILDER.count(resolved, resolved.sheets().getFirst());
        return ((Number) STORE.list(resolved.scope(), query.sql(), query.params()).getFirst().get("n")).longValue();
    }

    static List<Object> values(List<Map<String, Object>> rows, String code) {
        return rows.stream().map(row -> row.get(code)).toList();
    }
}
