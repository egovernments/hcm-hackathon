package org.egov.hcm.report.core.spec;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Duration;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Collection;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.lang.reflect.Proxy;
import java.util.Map;
import java.util.Optional;
import java.util.function.Function;
import java.util.stream.Stream;
import org.egov.hcm.report.adapter.configfile.ConfigFileAdapter;
import org.egov.hcm.report.core.config.TemplateCatalog.Access;
import org.egov.hcm.report.core.config.TemplateCatalog.Layout;
import org.egov.hcm.report.core.config.TemplateCatalog.Template;
import org.egov.hcm.report.core.config.TemplateCatalog.SortDir;
import org.egov.hcm.report.core.config.TemplateCatalog.SortKey;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.core.scope.ScopeResolver;
import org.egov.hcm.report.core.scope.TestScopes;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.model.ReportSpec;
import org.egov.hcm.report.model.RunnableSpec;
import org.egov.hcm.report.port.ConfigPort;
import org.egov.hcm.report.port.ScopePort;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import tools.jackson.databind.json.JsonMapper;

class SpecResolverTests {

    static final ConfigPort CONFIG = new ConfigFileAdapter("../../hcm_report_templates.json", "config/role-mapping.json",
            "config/limits.json", "config/boundary-hierarchy.json");
    static final Map<String, List<String>> PATHS = Map.of(
            "BND_PROVINCE_A1", List.of("BND_COUNTRY_A", "BND_PROVINCE_A1"),
            "BND_DISTRICT_A1", List.of("BND_COUNTRY_A", "BND_PROVINCE_A1", "BND_DISTRICT_A1"),
            "BND_DISTRICT_A2", List.of("BND_COUNTRY_A", "BND_PROVINCE_A1", "BND_DISTRICT_A2"),
            "BND_POST_A1_1", List.of("BND_COUNTRY_A", "BND_PROVINCE_A1", "BND_DISTRICT_A1", "BND_POST_A1_1"));
    static final ScopePort PORT = new ScopePort() {
        @Override
        public List<Context> contexts(String tenantId, String userUuid) {
            return List.of();
        }

        @Override
        public List<Context> campaigns(String tenantId) {
            return List.of();
        }

        @Override
        public Map<String, List<String>> paths(ResolvedScope scope, Collection<String> codes) {
            Map<String, List<String>> found = new HashMap<>();
            codes.stream().filter(PATHS::containsKey).forEach(code -> found.put(code, PATHS.get(code)));
            return found;
        }
    };
    static final SpecResolver RESOLVER = new SpecResolver(CONFIG,
            new ScopeResolver(PORT, CONFIG, Duration.ZERO, Duration.ZERO, 10, Duration.ZERO, Duration.ofSeconds(30)), "UTC");
    static final JsonMapper JSON = JsonMapper.builder().build();
    static final String HOSTILE = "x'); DROP TABLE t; --";

    static final ResolvedScope NATIONAL = scope("NATIONAL_SUPERVISOR", null, 1, "BND_COUNTRY_A");
    static final ResolvedScope DISTRICT = scope("DISTRICT_SUPERVISOR", null, 3, "BND_DISTRICT_A1");
    static final ResolvedScope WAREHOUSE = scope("WAREHOUSE_MANAGER", null, 3, "BND_DISTRICT_A1");

    static ResolvedScope scope(String role, String campaignType, int level, String... codes) {
        return TestScopes.of("tenant.a", "CTX-A", CONFIG.role(role).orElseThrow(), campaignType, level, codes);
    }

    static Map<String, Object> spec(Object... pairs) {
        Map<String, Object> spec = new LinkedHashMap<>(Map.of("tenantId", "tenant.a", "contextId", "CTX-A"));
        for (int i = 0; i < pairs.length; i += 2) {
            spec.put((String) pairs[i], pairs[i + 1]);
        }
        return spec;
    }

    static ResolvedSpec resolve(ResolvedScope scope, Map<String, Object> spec) {
        return RESOLVER.resolve(JSON.convertValue(spec, ReportSpec.class), scope);
    }

    static void assertRefused(ResolvedScope scope, Map<String, Object> spec, ErrorCode code) {
        assertThatThrownBy(() -> resolve(scope, spec)).isInstanceOfSatisfying(ReportException.class, e -> {
            assertThat(e.code()).isEqualTo(code);
            assertThat(e.description() + e.params()).doesNotContain(HOSTILE);
        });
    }

    static List<String> keys(ResolvedSheet sheet) {
        return sheet.columns().stream().map(SpecColumn::key).toList();
    }

    @Test
    void templateResolvesWithItsDefaults() {
        ResolvedSpec spec = resolve(NATIONAL, spec("templateCode", "COVERAGE_BY_BOUNDARY"));
        assertThat(spec.templateCode()).isEqualTo("COVERAGE_BY_BOUNDARY");
        assertThat(spec.datasetKey()).isEqualTo("coverage");
        assertThat(spec.timezone()).isEqualTo(ZoneId.of("UTC"));
        assertThat(spec.explainCode()).isNotBlank();
        assertThat(spec.boundaryCodes()).isEmpty();
        ResolvedSheet sheet = spec.sheets().getFirst();
        assertThat(sheet.layout()).isEqualTo(Layout.AGGREGATE);
        assertThat(keys(sheet)).containsExactly("boundary", "cycle", "target", "reached", "quantity", "coverage_pct", "gap");
        assertThat(sheet.groupBy()).containsExactly("boundary", "cycle");
        assertThat(sheet.sort()).containsExactly(new SortKey("coverage_pct", SortDir.ASC));
        assertThat(sheet.boundaryLevel()).isEqualTo(2);
        assertThat(sheet.column("coverage_pct").orElseThrow().measure()).isNotNull();
        assertThat(sheet.column("boundary").orElseThrow().boundaryFields()).hasSize(6);
    }

    @Test
    void columnsCanBeChosenAndReorderedButOnlyFromTheSheet() {
        ResolvedSpec spec = resolve(NATIONAL, spec("templateCode", "COVERAGE_BY_BOUNDARY",
                "sheets", List.of(Map.of("key", "coverage", "columns", List.of("coverage_pct", "boundary", "target")))));
        assertThat(keys(spec.sheets().getFirst())).containsExactly("coverage_pct", "boundary", "target");
        assertThat(spec.sheets().getFirst().groupBy()).containsExactly("boundary");
        assertThat(spec.toSpec().getSheets().getFirst().getColumns()).containsExactly("coverage_pct", "boundary", "target");
        assertRefused(NATIONAL, spec("templateCode", "COVERAGE_BY_BOUNDARY",
                "sheets", List.of(Map.of("key", "coverage", "columns", List.of("boundary", "username")))), ErrorCode.INVALID_SPEC);
        assertRefused(NATIONAL, spec("templateCode", "COVERAGE_BY_BOUNDARY",
                "sheets", List.of(Map.of("key", "other", "columns", List.of("boundary")))), ErrorCode.INVALID_SPEC);
        assertRefused(NATIONAL, spec("templateCode", "COVERAGE_BY_BOUNDARY",
                "sheets", List.of(Map.of("key", "coverage"), Map.of("key", "coverage"))), ErrorCode.INVALID_SPEC);
    }

    @Test
    void sortKeysAreSelectedColumnsAndPersonalDataOnlyForRolesThatSeeIt() {
        ResolvedSpec spec = resolve(NATIONAL, spec("templateCode", "COVERAGE_BY_BOUNDARY", "sheets",
                List.of(Map.of("key", "coverage", "sort", List.of(Map.of("key", "gap", "dir", "desc"))))));
        assertThat(spec.sheets().getFirst().sort()).containsExactly(new SortKey("gap", SortDir.DESC));
        assertRefused(NATIONAL, spec("templateCode", "COVERAGE_BY_BOUNDARY", "sheets", List.of(Map.of("key", "coverage",
                "columns", List.of("boundary", "target"), "sort", List.of(Map.of("key", "gap", "dir", "asc"))))), ErrorCode.INVALID_SPEC);
        Map<String, Object> byName = spec("templateCode", "BENEFICIARY_LIST", "sheets",
                List.of(Map.of("key", "data", "sort", List.of(Map.of("key", "username", "dir", "asc")))));
        assertRefused(NATIONAL, byName, ErrorCode.INVALID_SPEC);
        assertThat(resolve(DISTRICT, byName).sheets().getFirst().sort()).containsExactly(new SortKey("username", SortDir.ASC));
    }

    @Test
    void templateDefaultSortSkipsColumnsTheUserDropped() {
        ResolvedSpec spec = resolve(NATIONAL, spec("templateCode", "COVERAGE_BY_BOUNDARY",
                "sheets", List.of(Map.of("key", "coverage", "columns", List.of("boundary", "target")))));
        assertThat(spec.sheets().getFirst().sort()).isEmpty();
    }

    @Test
    void unknownDisabledAndNotAllowedTemplatesAreRefused() {
        assertRefused(NATIONAL, spec("templateCode", "NO_SUCH_TEMPLATE"), ErrorCode.INVALID_SPEC);
        assertRefused(NATIONAL, spec("templateCode", "SUPERVISION_CHECKLIST"), ErrorCode.INVALID_SPEC);
        assertRefused(WAREHOUSE, spec("templateCode", "BENEFICIARY_LIST"), ErrorCode.FEATURE_NOT_ALLOWED);
        assertThat(resolve(WAREHOUSE, spec("templateCode", "STOCK_MOVEMENTS")).datasetKey()).isEqualTo("stock_movements");
        assertRefused(NATIONAL, spec("templateCode", "COVERAGE_BY_BOUNDARY", "dataset", "household"), ErrorCode.INVALID_SPEC);
        assertRefused(NATIONAL, spec(), ErrorCode.INVALID_SPEC);
        assertRefused(NATIONAL, spec("specRef", "ref-1", "templateCode", "COVERAGE_BY_BOUNDARY"), ErrorCode.INVALID_SPEC);
    }

    @Test
    void campaignTypeOfTheTemplateMustMatch() {
        assertRefused(scope("NATIONAL_SUPERVISOR", "ITN", 1, "BND_COUNTRY_A"), spec("templateCode", "SMC_CHILDREN_TREATED"),
                ErrorCode.INVALID_SPEC);
        assertThat(resolve(scope("NATIONAL_SUPERVISOR", "SMC", 1, "BND_COUNTRY_A"), spec("templateCode", "SMC_CHILDREN_TREATED"))
                .templateCode()).isEqualTo("SMC_CHILDREN_TREATED");
    }

    @Test
    void tenantAndCampaignMustBeTheOnesOfTheScope() {
        assertRefused(NATIONAL, spec("tenantId", "tenant.b", "templateCode", "COVERAGE_BY_BOUNDARY"), ErrorCode.SCOPE_DENIED);
        assertRefused(NATIONAL, spec("contextId", "CTX-B", "templateCode", "COVERAGE_BY_BOUNDARY"), ErrorCode.OUT_OF_SCOPE);
        Map<String, Object> runnable = spec("templateCode", "COVERAGE_BY_BOUNDARY", "format", "XLSX");
        assertThat(RESOLVER.resolve(JSON.convertValue(runnable, RunnableSpec.class), NATIONAL).format()).hasToString("XLSX");
    }

    @Test
    void boundaryCodesOnlyNarrowTheScope() {
        ResolvedSpec spec = resolve(NATIONAL, spec("templateCode", "COVERAGE_BY_BOUNDARY", "boundaryCodes", List.of("BND_DISTRICT_A1")));
        assertThat(spec.scope().codes()).containsExactly("BND_DISTRICT_A1");
        assertThat(spec.scope().level()).isEqualTo(3);
        assertThat(spec.boundaryCodes()).containsExactly("BND_DISTRICT_A1");
        assertThat(spec.sheets().getFirst().boundaryLevel()).isEqualTo(4);
        assertRefused(DISTRICT, spec("templateCode", "COVERAGE_BY_BOUNDARY", "boundaryCodes", List.of("BND_DISTRICT_A2")),
                ErrorCode.OUT_OF_SCOPE);
        assertThatThrownBy(() -> resolve(DISTRICT, spec("templateCode", "COVERAGE_BY_BOUNDARY", "boundaryCodes", List.of(HOSTILE))))
                .isInstanceOfSatisfying(ReportException.class, e -> assertThat(e.code()).isEqualTo(ErrorCode.OUT_OF_SCOPE));
    }

    @Test
    void aBoundaryOfAFixedTypeIsRequiredWhereTheTemplateSaysSo() {
        String code = "ITN_HOUSEHOLD_DISTRIBUTION_BY_DISTRICT";
        assertRefused(NATIONAL, spec("templateCode", code), ErrorCode.INVALID_SPEC);
        assertRefused(NATIONAL, spec("templateCode", code, "boundaryCodes", List.of("BND_POST_A1_1")), ErrorCode.INVALID_SPEC);
        assertThat(resolve(NATIONAL, spec("templateCode", code, "boundaryCodes", List.of("BND_DISTRICT_A1"))).scope().level())
                .isEqualTo(3);
    }

    @Test
    void filtersAreCheckedAgainstTheirTypeAndValueSet() {
        ResolvedSpec spec = resolve(NATIONAL, spec("templateCode", "BENEFICIARY_LIST", "filters", Map.of(
                "cycle", Map.of("values", List.of(1, 2, 2)),
                "date_range", Map.of("from", "2026-01-01", "to", "2026-01-31"),
                "administration_status", Map.of("values", List.of("ADMINISTRATION_SUCCESS")),
                "product", Map.of("values", List.of("SPAQ 1")))));
        Map<String, FilterSetting> filters = spec.sheets().getFirst().filters();
        assertThat(filters.get("cycle").values()).containsExactly(1L, 2L);
        assertThat(filters.get("date_range").from()).isEqualTo(LocalDate.of(2026, 1, 1));
        assertThat(filters.get("administration_status").column()).isEqualTo("administration_status");
        assertThat(filters.get("product").column()).isEqualTo("product_name");
        assertThat(spec.toSpec().getFilters()).containsKeys("cycle", "date_range", "product");
    }

    static Stream<Arguments> badFilters() {
        return Stream.of(
                Arguments.of("campaign", Map.of("values", List.of("CTX-A"))),
                Arguments.of("boundary", Map.of("values", List.of("BND_DISTRICT_A1"))),
                Arguments.of("unknown_filter", Map.of("values", List.of("x"))),
                Arguments.of("administration_status", Map.of("values", List.of("NOT_IN_THE_SET"))),
                Arguments.of("administration_status", Map.of("values", List.of("ADMINISTRATION_SUCCESS", "VISITED"))),
                Arguments.of("administration_status", Map.of("values", List.of(3))),
                Arguments.of("date_range", Map.of("from", "2026-02-01", "to", "2026-01-31")),
                Arguments.of("date_range", Map.of("values", List.of("2026-01-01"))),
                Arguments.of("cycle", Map.of("values", List.of("1"))),
                Arguments.of("cycle", Map.of("values", List.of(1.5))),
                Arguments.of("cycle", Map.of("values", List.of(true))),
                Arguments.of("cycle", Map.of("values", List.of(Map.of("a", 1)))),
                Arguments.of("cycle", Map.of("values", List.of(List.of(1)))),
                Arguments.of("cycle", Map.of("values", List.of(0))),
                Arguments.of("cycle", Map.of("values", List.of(256))),
                Arguments.of("cycle", Map.of("values", List.of(99999999999L))),
                Arguments.of("cycle", Map.of("from", "2026-01-01")),
                Arguments.of("product", Map.of("values", List.of(HOSTILE))),
                Arguments.of(HOSTILE, Map.of("values", List.of("x"))));
    }

    @ParameterizedTest
    @MethodSource("badFilters")
    void badFilterValuesAreInvalidSpec(String key, Map<String, Object> value) {
        assertRefused(NATIONAL, spec("templateCode", "BENEFICIARY_LIST", "filters", Map.of(key, value)), ErrorCode.INVALID_SPEC);
    }

    @Test
    void templateParamsAndBoundaryLevelAreApplied() {
        ResolvedSpec delivery = resolve(NATIONAL, spec("templateCode", "ITN_HOUSEHOLD_DELIVERY_STATUS"));
        assertThat(delivery.filters().get("date_field").values()).containsExactly("registration");
        ResolvedSpec coverage = resolve(NATIONAL, spec("templateCode", "COVERAGE_BY_BOUNDARY",
                "filters", Map.of("boundary_level", Map.of("values", List.of("DISTRICT")))));
        assertThat(coverage.sheets().getFirst().boundaryLevel()).isEqualTo(3);
        assertRefused(DISTRICT, spec("templateCode", "COVERAGE_BY_BOUNDARY",
                "filters", Map.of("boundary_level", Map.of("values", List.of("PROVINCE")))), ErrorCode.INVALID_SPEC);
        assertRefused(NATIONAL, spec("templateCode", "COVERAGE_BY_BOUNDARY",
                "filters", Map.of("boundary_level", Map.of("values", List.of("PLANET")))), ErrorCode.INVALID_SPEC);
    }

    @Test
    void aFilterWithoutAColumnIsDroppedAtItsDefaultAndRefusedWhenChanged() {
        ResolvedSpec spec = resolve(NATIONAL, spec("templateCode", "USER_PERFORMANCE"));
        assertThat(spec.sheets().getFirst().filters()).doesNotContainKey("measure");
        assertThat(resolve(NATIONAL, spec("templateCode", "USER_PERFORMANCE",
                "filters", Map.of("measure", Map.of("values", List.of("ADMINISTRATION_SUCCESS"))))).filters()).isEqualTo(spec.filters());
        assertRefused(NATIONAL, spec("templateCode", "SYNC_STATUS",
                "filters", Map.of("not_synced_hours", Map.of("values", List.of(48)))), ErrorCode.INVALID_SPEC);
        assertThat(resolve(NATIONAL, spec("templateCode", "UNSYNCED_DEVICES")).filters().get("not_synced_hours").values()).containsExactly(24L);
        assertRefused(NATIONAL, spec("templateCode", "USER_PERFORMANCE",
                "filters", Map.of("cycle", Map.of("values", List.of(1)))), ErrorCode.INVALID_SPEC);
        ResolvedSpec household = resolve(NATIONAL, spec("templateCode", "HOUSEHOLD_LIST",
                "filters", Map.of("delivery_status", Map.of("values", List.of("DELIVERED")))));
        assertThat(household.sheets().getFirst().filters().get("delivery_status").column()).isEqualTo("bednet_delivery_status");
    }

    @Test
    void aReportWithAColumnPerDayCoversTheCampaignUnlessTheUserPicksDates() {
        LocalDate start = LocalDate.of(2026, 1, 5);
        LocalDate end = LocalDate.of(2026, 1, 9);
        ResolvedScope dated = TestScopes.of("tenant.a", "CTX-A", CONFIG.role("NATIONAL_SUPERVISOR").orElseThrow(), 1,
                start, end, "BND_COUNTRY_A");
        for (String code : List.of("USER_PERFORMANCE", "USER_DAYWISE_DISTRIBUTION")) {
            ResolvedSpec spec = resolve(dated, spec("templateCode", code));
            FilterSetting range = spec.sheets().getFirst().filters().get("date_range");
            assertThat(range.from()).isEqualTo(start);
            assertThat(range.to()).isEqualTo(end);
            assertThat(range.explicit()).isFalse();
            assertThat(RESOLVER.resolve(spec.toSpec(), dated).filters()).isEqualTo(spec.filters());
            FilterSetting chosen = resolve(dated, spec("templateCode", code, "filters",
                    Map.of("date_range", Map.of("from", "2026-01-07")))).filters().get("date_range");
            assertThat(chosen.from()).isEqualTo(LocalDate.of(2026, 1, 7));
            assertThat(chosen.to()).isNull();
            assertThat(chosen.explicit()).isTrue();
            assertThat(resolve(NATIONAL, spec("templateCode", code)).filters()).doesNotContainKey("date_range");
        }
        assertThat(resolve(dated, spec("templateCode", "COVERAGE_BY_BOUNDARY")).filters()).doesNotContainKey("date_range");
    }

    @Test
    void inlineDatasetSpecNeedsSheetsWithColumnsOfTheDataset() {
        ResolvedSpec spec = resolve(NATIONAL, spec("dataset", "stock_movements",
                "sheets", List.of(Map.of("key", "moves", "columns", List.of("record_date", "quantity", "boundary")))));
        ResolvedSheet sheet = spec.sheets().getFirst();
        assertThat(sheet.layout()).isEqualTo(Layout.LIST);
        assertThat(keys(sheet)).containsExactly("record_date", "quantity", "boundary");
        assertThat(sheet.sort()).containsExactly(new SortKey("record_date", SortDir.ASC));
        assertRefused(NATIONAL, spec("dataset", "stock_movements"), ErrorCode.INVALID_SPEC);
        assertRefused(NATIONAL, spec("dataset", "stock_movements", "sheets", List.of(Map.of("key", "moves"))), ErrorCode.INVALID_SPEC);
        assertRefused(NATIONAL, spec("dataset", "stock_movements",
                "sheets", List.of(Map.of("key", "moves", "columns", List.of("target")))), ErrorCode.INVALID_SPEC);
        assertRefused(NATIONAL, spec("dataset", "voucher_exceptions",
                "sheets", List.of(Map.of("key", "v", "columns", List.of("comments")))), ErrorCode.INVALID_SPEC);
        assertRefused(WAREHOUSE, spec("dataset", "beneficiary_delivery",
                "sheets", List.of(Map.of("key", "b", "columns", List.of("age")))), ErrorCode.FEATURE_NOT_ALLOWED);
    }

    static ConfigPort withMinBoundaryLevel(int level, String... codes) {
        List<String> limited = List.of(codes);
        Function<Template, Template> limit = t -> !limited.contains(t.code()) ? t
                : new Template(t.code(), t.kind(), t.base(), t.enabled(), t.titleCode(), t.descriptionCode(), t.categoryCode(),
                        t.tagCodes(), t.campaignTypes(), t.dataset(), t.filters(), t.params(), t.sheets(), t.logic(),
                        new Access(t.access().visibility(), t.access().roles(), level), t.output(), t.schedule(),
                        t.delivery(), t.alerts(), t.insights());
        return (ConfigPort) Proxy.newProxyInstance(ConfigPort.class.getClassLoader(), new Class<?>[] {ConfigPort.class},
                (proxy, method, args) -> {
                    Object result = method.invoke(CONFIG, args);
                    if (result instanceof Optional<?> found && found.orElse(null) instanceof Template t) {
                        return Optional.of(limit.apply(t));
                    }
                    if (List.of("templates", "templatesFor").contains(method.getName())) {
                        return ((Collection<?>) result).stream().map(t -> limit.apply((Template) t)).toList();
                    }
                    return result;
                });
    }

    @Test
    void aTemplateWithAMinimumBoundaryLevelIsNotRunBelowIt() {
        ConfigPort limited = withMinBoundaryLevel(2, "STOCK_MOVEMENTS", "STOCK_TRANSACTIONS");
        SpecResolver resolver = new SpecResolver(limited,
                new ScopeResolver(PORT, limited, Duration.ZERO, Duration.ZERO, 10, Duration.ZERO, Duration.ofSeconds(30)), "UTC");
        Map<String, Object> template = spec("templateCode", "STOCK_MOVEMENTS");
        Map<String, Object> inline = spec("dataset", "stock_movements",
                "sheets", List.of(Map.of("key", "m", "columns", List.of("record_date", "quantity"))));
        for (Map<String, Object> spec : List.of(template, inline)) {
            assertThat(resolver.resolve(JSON.convertValue(spec, ReportSpec.class), NATIONAL).datasetKey()).isEqualTo("stock_movements");
            Map<String, Object> province = new LinkedHashMap<>(spec);
            province.put("boundaryCodes", List.of("BND_PROVINCE_A1"));
            assertThat(resolver.resolve(JSON.convertValue(province, ReportSpec.class), NATIONAL).scope().level()).isEqualTo(2);
            Map<String, Object> district = new LinkedHashMap<>(spec);
            district.put("boundaryCodes", List.of("BND_DISTRICT_A1"));
            for (var call : List.<Runnable>of(() -> resolver.resolve(JSON.convertValue(district, ReportSpec.class), NATIONAL),
                    () -> resolver.resolve(JSON.convertValue(spec, ReportSpec.class), WAREHOUSE))) {
                assertThatThrownBy(call::run).isInstanceOfSatisfying(ReportException.class,
                        e -> assertThat(e.code()).isEqualTo(ErrorCode.FEATURE_NOT_ALLOWED));
            }
        }
    }

    @Test
    void inlineColumnsAreOnlyThoseTheRolesTemplatesShow() {
        ResolvedScope facility = scope("HEALTH_FACILITY_SUPERVISOR", null, 4, "BND_POST_A1_1");
        Map<String, Object> mobile = spec("dataset", "household",
                "sheets", List.of(Map.of("key", "h", "columns", List.of("household_id", "household_head_mobile_number"))));
        assertRefused(facility, mobile, ErrorCode.INVALID_SPEC);
        assertThat(keys(resolve(NATIONAL, mobile).sheets().getFirst()))
                .containsExactly("household_id", "household_head_mobile_number");
        assertThat(keys(resolve(facility, spec("dataset", "household",
                "sheets", List.of(Map.of("key", "h", "columns", List.of("household_id", "household_head_name"))))).sheets().getFirst()))
                .containsExactly("household_id", "household_head_name");
    }

    @Test
    void aFallbackSortOnPersonalDataIsDroppedForRolesThatDoNotSeeIt() {
        assertThat(resolve(NATIONAL, spec("templateCode", "USER_PERFORMANCE")).sheets().getFirst().sort()).isEmpty();
        assertThat(resolve(DISTRICT, spec("templateCode", "USER_PERFORMANCE")).sheets().getFirst().sort())
                .containsExactly(new SortKey("username", SortDir.ASC));
        assertRefused(NATIONAL, spec("templateCode", "USER_PERFORMANCE", "sheets",
                List.of(Map.of("key", "data", "sort", List.of(Map.of("key", "name_of_user", "dir", "desc"))))), ErrorCode.INVALID_SPEC);
        assertRefused(NATIONAL, spec("dataset", "household", "sheets", List.of(Map.of("key", "h",
                "columns", List.of("household_id", "household_head_name"),
                "sort", List.of(Map.of("key", "household_head_name", "dir", "asc"))))), ErrorCode.INVALID_SPEC);
    }

    @Test
    void splitByIsASelectedColumnThatIsNotPersonalData() {
        ResolvedSpec spec = resolve(NATIONAL, spec("templateCode", "STOCK_MOVEMENTS",
                "sheets", List.of(Map.of("key", "data", "splitBy", "product_name"))));
        assertThat(spec.sheets().getFirst().splitBy()).isEqualTo("product_name");
        for (String bad : List.of("username", "quantity_x", HOSTILE)) {
            assertRefused(NATIONAL, spec("templateCode", "STOCK_MOVEMENTS",
                    "sheets", List.of(Map.of("key", "data", "splitBy", bad))), ErrorCode.INVALID_SPEC);
        }
        assertThat(resolve(NATIONAL, spec("templateCode", "BENEFICIARY_COHORT")).sheets().getFirst().splitBy()).isEqualTo("boundary");
    }

    @Test
    void timezoneIsAnIanaId() {
        assertThat(resolve(NATIONAL, spec("templateCode", "COVERAGE_BY_BOUNDARY", "timezone", "Africa/Lagos")).timezone())
                .isEqualTo(ZoneId.of("Africa/Lagos"));
        assertRefused(NATIONAL, spec("templateCode", "COVERAGE_BY_BOUNDARY", "timezone", "UTC+3"), ErrorCode.INVALID_SPEC);
        assertRefused(NATIONAL, spec("templateCode", "COVERAGE_BY_BOUNDARY", "timezone", HOSTILE), ErrorCode.INVALID_SPEC);
    }

    @Test
    void hostileStringsInFreeFieldsEndAsInvalidSpec() {
        List<Map<String, Object>> hostile = List.of(
                spec("templateCode", HOSTILE),
                spec("dataset", HOSTILE, "sheets", List.of(Map.of("key", "a", "columns", List.of("age")))),
                spec("dataset", "stock_movements", "sheets", List.of(Map.of("key", HOSTILE, "columns", List.of("quantity")))),
                spec("dataset", "stock_movements", "sheets", List.of(Map.of("key", "a", "columns", List.of(HOSTILE)))),
                spec("templateCode", "STOCK_MOVEMENTS", "sheets", List.of(Map.of("key", HOSTILE))),
                spec("templateCode", "STOCK_MOVEMENTS", "sheets", List.of(Map.of("key", "data", "columns", List.of(HOSTILE)))),
                spec("templateCode", "STOCK_MOVEMENTS", "sheets",
                        List.of(Map.of("key", "data", "sort", List.of(Map.of("key", HOSTILE, "dir", "asc"))))),
                spec("templateCode", "STOCK_MOVEMENTS", "filters", Map.of("transaction_type", Map.of("values", List.of(HOSTILE)))),
                spec("templateCode", "STOCK_MOVEMENTS", "filters", Map.of("facility", Map.of("values", List.of(HOSTILE)))),
                spec("templateCode", "SYNC_STATUS", "filters", Map.of("role", Map.of("values", List.of(HOSTILE)))));
        for (Map<String, Object> spec : hostile) {
            assertRefused(NATIONAL, spec, ErrorCode.INVALID_SPEC);
        }
    }
}
