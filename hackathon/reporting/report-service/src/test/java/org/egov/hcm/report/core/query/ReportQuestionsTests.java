package org.egov.hcm.report.core.query;

import static org.assertj.core.api.Assertions.assertThat;
import static org.egov.hcm.report.core.query.QueryFixture.BUILDER;
import static org.egov.hcm.report.core.query.QueryFixture.CONFIG;
import static org.egov.hcm.report.core.query.QueryFixture.JSON;
import static org.egov.hcm.report.core.query.QueryFixture.NATIONAL;
import static org.egov.hcm.report.core.query.QueryFixture.SPECS;
import static org.egov.hcm.report.core.query.QueryFixture.STORE;
import static org.egov.hcm.report.core.query.QueryFixture.resolve;
import static org.egov.hcm.report.core.query.QueryFixture.spec;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.stream.Collectors;
import org.egov.hcm.report.core.config.Messages;
import org.egov.hcm.report.core.config.TemplateCatalog.Template;
import org.egov.hcm.report.core.run.QuestionSettings;
import org.egov.hcm.report.core.run.ReportQuestions;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.core.scope.TestScopes;
import org.egov.hcm.report.core.spec.ResolvedSheet;
import org.egov.hcm.report.core.spec.ResolvedSpec;
import org.egov.hcm.report.core.spec.SpecResolver;
import org.egov.hcm.report.model.ReportQuestion;
import org.egov.hcm.report.model.ReportQuestionOption;
import org.egov.hcm.report.model.ReportSpec;
import org.junit.jupiter.api.Test;

class ReportQuestionsTests {

    static final ReportQueries QUERIES = new ReportQueries(BUILDER, STORE);
    static final List<String> AREAS = List.of("BND_COUNTRY_A", "BND_PROVINCE_A1", "BND_DISTRICT_A1", "BND_POST_A1_1", "BND_LOCALITY_A1");

    static ReportQuestions questions(int max) {
        return new ReportQuestions(SPECS, CONFIG, BUILDER, QUERIES, (tenant, locale, codes) -> Messages.of(locale), new QuestionSettings(max, 12, 80));
    }

    static ResolvedSpec answered(ResolvedSpec spec, ReportQuestionOption option) {
        if (option.getSpec() != null) {
            return SPECS.resolve(JSON.readValue(JSON.writeValueAsString(option.getSpec()), ReportSpec.class), spec.scope());
        }
        ReportSpec next = spec.toSpec();
        var patch = option.getSpecPatch();
        if (patch.getFilters() != null && !patch.getFilters().isEmpty()) {
            var filters = new LinkedHashMap<>(next.getFilters() == null ? Map.of() : next.getFilters());
            filters.putAll(patch.getFilters());
            next.filters(JSON.convertValue(filters, JSON.getTypeFactory().constructMapType(LinkedHashMap.class, String.class,
                    org.egov.hcm.report.model.FilterValue.class)));
        }
        if (patch.getSheets() != null && !patch.getSheets().isEmpty()) {
            next.sheets(patch.getSheets());
        }
        return SPECS.resolve(JSON.readValue(JSON.writeValueAsString(next), ReportSpec.class), spec.scope());
    }

    static void runs(ResolvedSpec spec) {
        for (ResolvedSheet sheet : spec.sheets()) {
            QUERIES.slices(spec, sheet).forEach(slice -> {
                Query rows = BUILDER.rows(spec, sheet, slice, null);
                assertThat(STORE.list(spec.scope(), rows.sql(), rows.params())).isNotNull();
            });
        }
    }

    @Test
    void everyOptionOfEveryTemplateAndRoleGivesAReportThatRuns() {
        Map<String, Set<String>> asked = new TreeMap<>();
        CONFIG.roles(List.of("NATIONAL_SUPERVISOR", "PROVINCIAL_SUPERVISOR", "DISTRICT_SUPERVISOR", "WAREHOUSE_MANAGER",
                "HEALTH_FACILITY_SUPERVISOR", "TEAM_SUPERVISOR")).forEach(role -> {
            int level = CONFIG.level(role.scopeLevel()).orElseThrow();
            ResolvedScope scope = TestScopes.of("tenant.a", "CTX-A", role, null, level, AREAS.get(level - 1));
            for (Template template : role.allowed(CONFIG.templates())) {
                if (!template.enabled() || !SpecResolver.atLevel(template, scope)) {
                    continue;
                }
                Map<String, Object> request = spec("templateCode", template.code(), "format", "CSV");
                if (template.code().equals("ITN_HOUSEHOLD_DISTRIBUTION_BY_DISTRICT")) {
                    if (level > 3) {
                        continue;
                    }
                    request.put("boundaryCodes", List.of("BND_DISTRICT_A1"));
                }
                ResolvedSpec spec = resolve(scope, request);
                for (ReportQuestion question : questions(50).next(spec, Set.of(), 0)) {
                    asked.computeIfAbsent(template.code(), code -> new TreeSet<>()).add(question.getKey());
                    assertThat(question.getText()).isNotBlank().doesNotContain("{").doesNotStartWith("HCM_");
                    assertThat(question.getKey()).isNotIn("user", "facility", "boundary");
                    assertThat(question.getOptions().isEmpty()).isEqualTo(question.getInput() == ReportQuestion.InputEnum.DATE_RANGE);
                    for (ReportQuestionOption option : question.getOptions()) {
                        assertThat(option.getText()).as(question.getKey()).isNotBlank().hasSizeLessThanOrEqualTo(80).doesNotStartWith("HCM_");
                        ResolvedSpec next = answered(spec, option);
                        runs(next);
                        if (option.getSpec() == null) {
                            assertThat(questions(50).next(next, Set.of(), 0)).as(template.code()).extracting(ReportQuestion::getKey)
                                    .doesNotContain(question.getKey());
                        } else {
                            assertThat(role.allowed(CONFIG.templates())).extracting(Template::code).contains(next.templateCode());
                        }
                    }
                }
            }
        });
        assertThat(asked.get("COVERAGE_BY_BOUNDARY")).containsExactlyInAnyOrder("boundary_level", "date_range", "rows_below");
        assertThat(asked.entrySet().stream().filter(e -> e.getValue().contains("fewer_groups")).map(Map.Entry::getKey))
                .containsExactlyInAnyOrder("STOCK_RECONCILIATION", "USER_PERFORMANCE", "USER_DAYWISE_DISTRIBUTION");
        assertThat(asked.entrySet().stream().filter(e -> e.getValue().contains("rows_below")).map(Map.Entry::getKey))
                .containsExactlyInAnyOrder("COVERAGE_BY_BOUNDARY", "ITN_DISTRIBUTION_COVERAGE_BY_SITE");
        assertThat(asked.get("BENEFICIARY_LIST")).contains("summary", "administration_status");
        assertThat(asked.get("UNSYNCED_DEVICES")).contains("not_synced_hours");
    }

    @Test
    void coverageOffersTheCyclesOfTheCampaignAndEachOneRuns() {
        ResolvedSpec spec = resolve(CoverageBuilderTests.NORTH, CoverageBuilderTests.coverage(Map.of()));
        ReportQuestion cycle = questions(50).next(spec, Set.of(), 0).stream().filter(q -> q.getKey().equals("cycle")).findFirst().orElseThrow();
        assertThat(cycle.getOptions()).extracting(ReportQuestionOption::getText).containsExactly("Cycle 1", "Cycle 2");
        cycle.getOptions().forEach(option -> assertThat(rows(answered(spec, option))).isEqualTo(1));
    }

    @Test
    void aRoleWithoutTheSummaryIsNotOfferedIt() {
        ResolvedScope team = TestScopes.of("tenant.a", "CTX-A", CONFIG.role("WAREHOUSE_MANAGER").orElseThrow(), null, 3, "BND_DISTRICT_A1");
        ResolvedSpec stock = resolve(team, spec("templateCode", "STOCK_MOVEMENTS", "format", "CSV"));
        assertThat(questions(50).next(stock, Set.of(), 0).getFirst().getOptions().getFirst().getSpec().getTemplateCode()).isEqualTo("STOCK_RECONCILIATION");
        var narrow = new org.egov.hcm.report.core.config.RoleAccess("WAREHOUSE_MANAGER", "DISTRICT", List.of("STOCK_MOVEMENTS"), false,
                team.role().historyVisibility(), team.role().features(), null);
        ResolvedSpec only = resolve(TestScopes.of("tenant.a", "CTX-A", narrow, null, 3, "BND_DISTRICT_A1"), spec("templateCode", "STOCK_MOVEMENTS", "format", "CSV"));
        assertThat(questions(50).next(only, Set.of(), 0)).extracting(ReportQuestion::getKey).doesNotContain("summary");
    }

    static double total(ResolvedSpec spec, String column) {
        ResolvedSheet sheet = spec.sheets().getFirst();
        double sum = 0;
        for (var slice : QUERIES.slices(spec, sheet)) {
            sum += QueryFixture.run(spec, BUILDER.rows(spec, sheet, slice, null)).stream().mapToDouble(row -> ((Number) row.get(column)).doubleValue()).sum();
        }
        return sum;
    }

    static long rows(ResolvedSpec spec) {
        ResolvedSheet sheet = spec.sheets().getFirst();
        Query count = BUILDER.count(spec, sheet);
        return ((Number) STORE.list(spec.scope(), count.sql(), count.params()).getFirst().get("n")).longValue();
    }

    @Test
    void theTotalsStayRightWithFewerGroups() {
        for (Map.Entry<String, String> figure : Map.of("STOCK_RECONCILIATION", "in_hand", "USER_PERFORMANCE", "total",
                "USER_DAYWISE_DISTRIBUTION", "total").entrySet()) {
            ResolvedSpec spec = resolve(NATIONAL, spec("templateCode", figure.getKey(), "format", "CSV"));
            ReportQuestion question = questions(50).next(spec, Set.of(), 0).stream().filter(q -> q.getKey().equals("fewer_groups")).findFirst().orElseThrow();
            ResolvedSpec fewer = answered(spec, question.getOptions().getFirst());
            assertThat(total(fewer, figure.getValue())).as(figure.getKey()).isEqualTo(total(spec, figure.getValue())).isNotZero();
            assertThat(rows(fewer)).isPositive().isLessThanOrEqualTo(rows(spec));
            assertThat(fewer.sheets().getFirst().columns()).extracting(c -> c.key())
                    .doesNotContain("username", "name_of_user", "holder_name", "holder_type", "received", "issued");
        }
    }

    @Test
    void questionsMoveOnWithTheTurnAndAreNotRepeated() {
        ResolvedSpec spec = resolve(NATIONAL, spec("templateCode", "COVERAGE_BY_BOUNDARY", "format", "CSV"));
        ReportQuestions three = questions(3);
        List<ReportQuestion> first = three.next(spec, Set.of(), 0);
        assertThat(first).hasSize(3).isEqualTo(three.next(spec, Set.of(), 0));
        List<ReportQuestion> second = three.next(spec, Set.of(), 1);
        assertThat(second.getFirst().getKey()).isNotEqualTo(first.getFirst().getKey());
        assertThat(second).extracting(ReportQuestion::getText).doesNotContainAnyElementsOf(first.stream().map(ReportQuestion::getText).toList());
        Set<String> seen = first.stream().map(ReportQuestion::getKey).collect(Collectors.toSet());
        assertThat(three.next(spec, seen, 0)).extracting(ReportQuestion::getKey).doesNotContainAnyElementsOf(seen);
        List<String> all = new ArrayList<>(questions(50).next(spec, Set.of(), 0).stream().map(ReportQuestion::getKey).toList());
        assertThat(all).doesNotHaveDuplicates();
        assertThat(questions(50).next(spec, Set.copyOf(all), 0)).isEmpty();
    }
}
