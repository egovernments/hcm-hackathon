package org.egov.hcm.report.core.query;

import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.egov.hcm.report.AnalyticsTestStore;
import org.egov.hcm.report.adapter.clickhouse.ClickHouseAnalyticsStore;
import org.egov.hcm.report.adapter.configfile.ConfigFileAdapter;
import org.egov.hcm.report.adapter.stafftable.StaffTableScope;
import org.egov.hcm.report.core.scope.Identity;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.core.scope.ScopeResolver;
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
    static final ScopeResolver SCOPES = new ScopeResolver(new StaffTableScope(STORE, CONFIG, "project_staff_entity", "user_id",
            "project_entity", "dm_campaign_hierarchy", "src/test/resources/fixtures/assignment-fixture.json"),
            CONFIG, false, Duration.ZERO, Duration.ZERO, 100, Duration.ofSeconds(30));
    static final SpecResolver SPECS = new SpecResolver(CONFIG, SCOPES, "UTC");
    static final Map<String, String> TABLES = Map.of("individual", "analytics.stg_individual",
            "coverage-targets", "analytics.dm_targets_base", "coverage-reached", "analytics.dm_smc_administered_by_beneficiary",
            "household-distribution", "unifyhack_workspace.rpt_household_distribution",
            "registration-cells", "unifyhack_workspace.rpt_registration_location_cells");
    static final QueryBuilder BUILDER = new QueryBuilder(CONFIG, new QueryProperties(
            Map.of("unifyhack_workspace", "default", "analytics", "default"), TABLES, 200));
    static final JsonMapper JSON = JsonMapper.builder().build();

    static final ResolvedScope NATIONAL = scope(1, "NATIONAL_SUPERVISOR", "CTX-A");
    static final ResolvedScope DISTRICT_A1 = scope(2, "DISTRICT_SUPERVISOR", "CTX-A");
    static final ResolvedScope DISTRICT_A2 = scope(3, "DISTRICT_SUPERVISOR", "CTX-A");

    private QueryFixture() {
    }

    static ResolvedScope scope(int user, String role, String contextId) {
        return SCOPES.resolve(new Identity("00000000-0000-4000-8000-%012d".formatted(user), "tenant.a", List.of(role)), contextId);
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
