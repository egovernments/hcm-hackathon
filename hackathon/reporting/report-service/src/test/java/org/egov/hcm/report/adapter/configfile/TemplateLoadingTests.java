package org.egov.hcm.report.adapter.configfile;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.IOException;
import java.math.BigDecimal;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.function.Consumer;
import java.util.stream.Stream;
import org.egov.hcm.report.core.config.TemplateCatalog.Operand;
import org.egov.hcm.report.core.config.TemplateCatalog.PersonalData;
import org.egov.hcm.report.core.config.TemplateCatalog.RowLimit;
import org.egov.hcm.report.core.config.TemplateCatalog.RowScope;
import org.egov.hcm.report.core.config.TemplateCatalog.Template;
import org.egov.hcm.report.core.config.TemplateCatalog.Visibility;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;
import tools.jackson.databind.json.JsonMapper;

class TemplateLoadingTests {

    static final String REAL_TEMPLATES = "../../hcm_report_templates.json";
    static final String MINIMAL_TEMPLATES = "src/test/resources/fixtures/templates-minimal.json";
    private static final JsonMapper JSON = JsonMapper.builder().build();

    @TempDir
    Path dir;

    static final String MINIMAL_ROLES = "src/test/resources/fixtures/role-mapping-minimal.json";
    static final String ROLE_MAPPING = "config/role-mapping.json";
    static final String LIMITS = "config/limits.json";
    static final String HIERARCHY = "config/boundary-hierarchy.json";

    static ConfigFileAdapter real() {
        return withTemplates(REAL_TEMPLATES);
    }

    static ConfigFileAdapter minimal() {
        return new ConfigFileAdapter(MINIMAL_TEMPLATES, MINIMAL_ROLES, LIMITS, HIERARCHY);
    }

    static ConfigFileAdapter withTemplates(String templates) {
        return new ConfigFileAdapter(templates, ROLE_MAPPING, LIMITS, HIERARCHY);
    }

    @Test
    void realFileLoadsEveryTemplate() {
        ConfigFileAdapter config = real();
        assertThat(config.templates()).hasSize(29);
        assertThat(config.templates()).filteredOn(t -> !t.enabled()).extracting(Template::code).containsExactlyInAnyOrder(
                "SUPERVISION_CHECKLIST", "ITN_MISSING_VOUCHERS", "ITN_DUPLICATE_VOUCHERS",
                "SUPERVISOR_CHECKLIST_RESPONSES", "HOUSEHOLD_HEAD_DUPLICATES", "SI_STOCK_FLOW_RECONCILIATION");
        assertThat(config.templates()).allSatisfy(t -> {
            assertThat(t.dataset()).isNotNull();
            assertThat(t.sheets()).isNotEmpty();
            assertThat(t.logic()).isNotNull();
        });
        assertThat(config.template("BENEFICIARY_LIST").orElseThrow().output().rowLimits())
                .containsEntry("XLSX", new RowLimit(1000000, RowScope.SHEET))
                .containsEntry("PDF", new RowLimit(1000, RowScope.FILE));
        assertThat(config.column("holder_name").orElseThrow().personalData()).isEqualTo(new PersonalData(false, "holder_type", "STAFF"));
        assertThat(config.dataset("household").orElseThrow().join().on()).contains("tenant_id");
        assertThat(config.template("NOT_A_TEMPLATE")).isEmpty();
    }

    @Test
    void realPresetTakesBaseFieldsAndReplacesItsOwnWhole() {
        ConfigFileAdapter config = real();
        Template base = config.template("HOUSEHOLD_LIST").orElseThrow();
        Template preset = config.template("ITN_HOUSEHOLD_DELIVERY_STATUS").orElseThrow();
        assertThat(preset.dataset()).isEqualTo(base.dataset());
        assertThat(preset.logic()).isEqualTo(base.logic());
        assertThat(preset.output()).isEqualTo(base.output());
        assertThat(preset.sheets()).isNotEqualTo(base.sheets());
        assertThat(preset.params()).containsEntry("date_field", "registration");

        Template other = config.template("ITN_DISTRIBUTION_COVERAGE_BY_SITE").orElseThrow();
        assertThat(other.dataset()).isEqualTo("household_coverage");
        assertThat(config.template("COVERAGE_BY_BOUNDARY").orElseThrow().dataset()).isEqualTo("coverage");
    }

    @Test
    void realDefaultsFillWhatNeitherTemplateSets() {
        ConfigFileAdapter config = real();
        Template coverage = config.template("COVERAGE_BY_BOUNDARY").orElseThrow();
        assertThat(coverage.output()).isEqualTo(config.settings().defaults().output());
        assertThat(coverage.access()).isEqualTo(config.settings().defaults().access());
        assertThat(coverage.schedule()).isEqualTo(config.settings().defaults().schedule());
        assertThat(coverage.delivery()).isEqualTo(config.settings().defaults().delivery());

        Template list = config.template("SMC_CHILDREN_TREATED").orElseThrow();
        assertThat(list.output().formats()).containsExactly("XLSX", "CSV");
        assertThat(list.output().rowLimits()).isEqualTo(config.settings().defaults().output().rowLimits());
        assertThat(list.output().fileNamePattern()).isEqualTo(config.settings().defaults().output().fileNamePattern());
    }

    @Test
    void minimalFileResolvesEveryForm() {
        ConfigFileAdapter config = minimal();
        Template base = config.template("VISITS_BASE").orElseThrow();
        assertThat(base.sheets().getFirst().measures().getFirst().of()).containsExactly(
                new Operand(List.of("reached", "extra"), null), new Operand(List.of("target"), null));
        assertThat(base.sheets().getFirst().measures().getFirst().scale()).isEqualByComparingTo(BigDecimal.valueOf(100));
        assertThat(base.filters().get(2).required()).isTrue();
        assertThat(base.output().rowLimits().get("XLSX").per()).isEqualTo(RowScope.SHEET);

        Template people = config.template("VISITS_PEOPLE").orElseThrow();
        assertThat(people.output().formats()).containsExactly("CSV");
        assertThat(people.output().zipParts()).isFalse();
        assertThat(people.output().rowLimits()).isEqualTo(config.settings().defaults().output().rowLimits());
        assertThat(people.access().roles()).containsExactly("ROLE_A");
        assertThat(people.access().visibility()).isEqualTo(config.settings().defaults().access().visibility());
        assertThat(people.filters()).isEqualTo(base.filters());
        assertThat(people.tagCodes()).isEqualTo(base.tagCodes());
        assertThat(people.alerts()).isEmpty();
        assertThat(people.sheets().getFirst().columns().get(1).visible()).isFalse();

        assertThat(config.dataset("visits").orElseThrow().columns().get("person_name")).isNull();
        assertThat(config.dataset("visits").orElseThrow().columns().get("holder_name").lookup()).isEqualTo("person.name");
        assertThat(config.column("person_name").orElseThrow().personalData().always()).isTrue();
        assertThat(config.filter("visited").orElseThrow().defaultValue()).isEqualTo("YES");
        assertThat(config.valueSet("yes_no").orElseThrow()).hasSize(2);
    }

    @Test
    void templateIsDisabledByItsFlagAndADatasetWithBuilderCounts() {
        ConfigFileAdapter config = minimal();
        assertThat(config.template("PENDING_BASE").orElseThrow().enabled()).isFalse();
        assertThat(config.template("VISITS_COMPUTED").orElseThrow().enabled()).isTrue();
    }

    @Test
    void enabledTemplateOnADatasetWithoutSourceOrBuilderStopsLoading() {
        assertThatThrownBy(() -> load(dir, root -> obj(root, "/templates/3").put("enabled", true)))
                .hasMessageContaining("template PENDING_BASE: enabled but dataset pending has no source or builder");
    }

    static Stream<Arguments> brokenReferences() {
        return Stream.of(
                broken("template VISITS_BASE: unknown dataset nothing", root -> obj(root, "/templates/0").put("dataset", "nothing")),
                broken("sheet summary: unknown column ghost", root -> arr(root, "/templates/0/sheets/0/columns").add("ghost")),
                broken("sheet people: column share is not in dataset visits", root -> arr(root, "/templates/1/sheets/0/columns").add("share")),
                broken("template VISITS_BASE: unknown filter ghost", root -> arr(root, "/templates/0/filters").add("ghost")),
                broken("template VISITS_PEOPLE: param campaign_day is not one of its filters", root -> obj(root, "/templates/1/params").put("campaign_day", "1")),
                broken("filter visited: unknown valueSet ghost", root -> obj(root, "/filters/visited").put("valueSet", "ghost")),
                broken("column visited: unknown valueSet ghost", root -> obj(root, "/columns/visited").put("valueSet", "ghost")),
                broken("column holder_name: personalData depends on unknown column ghost", root -> obj(root, "/columns/holder_name/personalData").put("when", "ghost")),
                broken("dataset visits: unknown column ghost", root -> obj(root, "/datasets/visits/columns").put("ghost", "v.ghost")),
                broken("dataset visits: join does not include the tenant column", root -> obj(root, "/datasets/visits/join").putArray("on").add("person_ref")),
                broken("template VISITS_PEOPLE: extends unknown base GHOST", root -> obj(root, "/templates/1").put("extends", "GHOST")),
                broken("template VISITS_COMPUTED: extends VISITS_PEOPLE, which is not a base", root -> obj(root, "/templates/2").put("extends", "VISITS_PEOPLE")),
                broken("template VISITS_BASE: a base cannot extend another template", root -> obj(root, "/templates/0").put("extends", "PENDING_BASE")),
                broken("template PENDING_BASE: a base needs logic", root -> obj(root, "/templates/3").remove("logic")),
                broken("template VISITS_PEOPLE: duplicate code", root -> obj(root, "/templates/2").put("code", "VISITS_PEOPLE")),
                broken("sheet summary: ghost is used but is not a column of the sheet", root -> arr(root, "/templates/0/sheets/0/groupBy").add("ghost")),
                broken("sheet summary: holder_type is used but is not a column of the sheet", root -> arr(root, "/templates/0/sheets/0/measures/0/of").add("holder_type")),
                broken("sheet summary: splitBy ghost is neither a column nor a filter", root -> obj(root, "/templates/0/sheets/0").put("splitBy", "ghost")),
                broken("sheet data: pivot layout needs pivotBy", root -> obj(root, "/templates/3/sheets/0").remove("pivotBy")),
                broken("template VISITS_BASE: alert on ghost, not a column of the template", root -> obj(root, "/templates/0/alerts/0").put("measure", "ghost")),
                broken("template PENDING_BASE: unknown campaign type TYPE_Z", root -> arr(root, "/templates/3/campaignTypes").add("TYPE_Z")),
                broken("dataset visits: source is not a valid identifier", root -> obj(root, "/datasets/visits").put("source", "test_db.visits; drop table people")),
                broken("dataset visits: alias is not a valid identifier", root -> obj(root, "/datasets/visits").put("alias", "v drop")),
                broken("dataset visits: join.source is not a valid identifier", root -> obj(root, "/datasets/visits/join").put("source", "people drop")),
                broken("dataset visits: join.alias is not a valid identifier", root -> obj(root, "/datasets/visits/join").put("alias", "p.drop")),
                broken("dataset visits: join.on[2] is not a valid identifier", root -> arr(root, "/datasets/visits/join/on").add("person_ref) or (drop")),
                broken("dataset visits: tenantColumn is not a valid identifier", root -> obj(root, "/datasets/visits").put("tenantColumn", "v.tenant_id--drop")),
                broken("dataset visits: campaignColumn is not a valid identifier", root -> obj(root, "/datasets/visits").put("campaignColumn", "1 drop")),
                broken("dataset visits: cycleField is not a valid identifier", root -> obj(root, "/datasets/visits").put("cycleField", "v.cycle + drop")),
                broken("dataset visits: dateFields.visit is not a valid identifier", root -> obj(root, "/datasets/visits/dateFields").put("visit", "now() drop")),
                broken("dataset visits: boundaryColumns.boundary[2] is not a valid identifier", root -> arr(root, "/datasets/visits/boundaryColumns/boundary").add("v.level drop")),
                broken("dataset visits: filterValues.visited does not cover the listed values of the filter",
                        root -> obj(root, "/datasets/visits").putObject("filterValues").putObject("visited").putArray("YES")),
                broken("dataset visits: filterValues.visited: column ghost is not in the dataset",
                        root -> obj(root, "/datasets/visits").putObject("filterValues").putObject("visited").putArray("YES")
                                .addObject().putObject("when").putArray("ghost").add("X")),
                broken("dataset visits: tenantColumn and campaignColumn are required", root -> obj(root, "/datasets/visits").putNull("tenantColumn")),
                broken("dataset computed: tenantColumn and campaignColumn are required", root -> obj(root, "/datasets/computed").putNull("campaignColumn")),
                broken("dataset visits: columns.extra is not a column or an allowed expression", root -> obj(root, "/datasets/visits/columns").put("extra", "sleep(10) drop")),
                broken("dataset visits: columns.visited is not a column or an allowed expression", root -> obj(root, "/datasets/visits/columns").put("visited", "has(v.statuses, 'X') OR drop")),
                broken("dataset visits: columns.holder_name is not a valid lookup", root -> obj(root, "/datasets/visits/columns/holder_name").put("lookup", "person.name; drop")),
                broken("dataset visits: columns.holder_name is not a valid lookup", root -> obj(root, "/datasets/visits/columns/holder_name").put("ref", "v.holder_ref drop")),
                broken("dataset visits: unknown column ghost", root -> obj(root, "/datasets/visits/defaultSort/0").put("key", "ghost")),
                broken("template VISITS_BASE: access.minBoundaryLevel must be at least 1", root -> obj(root, "/templates/0").putObject("access").put("minBoundaryLevel", 0)),
                broken("version must be 2.0", root -> root.put("version", "1.0")));
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("brokenReferences")
    void brokenReferenceStopsLoading(String expected, Consumer<ObjectNode> change) {
        assertThatThrownBy(() -> load(dir, change))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining(expected)
                .hasMessageNotContaining("drop");
    }

    @Test
    void presetAccessFillsMissingFieldsFromItsBaseBeforeDefaults() throws IOException {
        ConfigFileAdapter config = load(dir, root -> {
            obj(root, "/templates/0").putObject("access").putArray("roles").add("ROLE_B");
            obj(root, "/templates/1").putObject("access").put("visibility", "TEAM");
        });
        Template people = config.template("VISITS_PEOPLE").orElseThrow();
        assertThat(people.access().roles()).containsExactly("ROLE_B");
        assertThat(people.access().visibility()).isEqualTo(Visibility.TEAM);
        assertThat(config.template("VISITS_COMPUTED").orElseThrow().access().roles()).containsExactly("ROLE_B");
        assertThat(config.template("VISITS_BASE").orElseThrow().access().visibility()).isEqualTo(Visibility.SYSTEM);
    }

    static Stream<Arguments> badShapes() {
        return Stream.of(
                broken("templates[0].layoutHint: unknown field layoutHint", root -> obj(root, "/templates/0").put("layoutHint", "x")),
                broken("templates[0].sheets[0].formula: unknown field formula", root -> obj(root, "/templates/0/sheets/0").put("formula", "a+b")),
                broken("datasets.visits.columns.holder_name.table: unknown field table", root -> obj(root, "/datasets/visits/columns/holder_name").put("table", "x")),
                broken("config.notes: unknown field notes", root -> obj(root, "/config").put("notes", "x")),
                broken("templates[0].sheets[0].layout: wrong type or value", root -> obj(root, "/templates/0/sheets/0").put("layout", "grid")),
                broken("templates[0].enabled: wrong type or value", root -> obj(root, "/templates/0").put("enabled", "yes")),
                broken("columns.person_name.personalData: wrong type or value", root -> obj(root, "/columns/person_name").put("personalData", "secret")),
                broken("Missing required creator property 'titleCode'", root -> obj(root, "/templates/0").remove("titleCode")));
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("badShapes")
    void badShapeStopsLoadingWithoutQuotingContent(String expected, Consumer<ObjectNode> change) {
        assertThatThrownBy(() -> load(dir, change))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining(expected)
                .hasMessageNotContaining("test_db")
                .hasMessageNotContaining("a+b")
                .hasMessageNotContaining("grid")
                .hasMessageNotContaining("secret");
    }

    @Test
    void missingOrUnsetPathStopsLoading() {
        assertThatThrownBy(() -> withTemplates(" ")).hasMessage("report.config.templates-file is not set");
        assertThatThrownBy(() -> withTemplates(dir.resolve("absent.json").toString()))
                .hasMessageStartingWith("report.config.templates-file: cannot read");
    }

    @Test
    void malformedJsonStopsLoading() throws IOException {
        Path file = Files.writeString(dir.resolve("broken.json"), "{\"version\": \"2.0\",");
        assertThatThrownBy(() -> withTemplates(file.toString())).hasMessageContaining("not valid JSON");
    }

    static ConfigFileAdapter load(Path dir, Consumer<ObjectNode> change) throws IOException {
        ObjectNode root = (ObjectNode) JSON.readTree(Path.of(MINIMAL_TEMPLATES).toFile());
        change.accept(root);
        Path file = dir.resolve("templates.json");
        Files.writeString(file, JSON.writeValueAsString(root));
        return new ConfigFileAdapter(file.toString(), MINIMAL_ROLES, LIMITS, HIERARCHY);
    }

    private static Arguments broken(String expected, Consumer<ObjectNode> change) {
        return Arguments.of(expected, change);
    }

    static ObjectNode obj(ObjectNode root, String pointer) {
        return (ObjectNode) root.at(pointer);
    }

    static ArrayNode arr(ObjectNode root, String pointer) {
        return (ArrayNode) root.at(pointer);
    }
}
