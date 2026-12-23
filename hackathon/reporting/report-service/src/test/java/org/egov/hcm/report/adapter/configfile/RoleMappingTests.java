package org.egov.hcm.report.adapter.configfile;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.egov.hcm.report.adapter.configfile.TemplateLoadingTests.HIERARCHY;
import static org.egov.hcm.report.adapter.configfile.TemplateLoadingTests.LIMITS;
import static org.egov.hcm.report.adapter.configfile.TemplateLoadingTests.MINIMAL_ROLES;
import static org.egov.hcm.report.adapter.configfile.TemplateLoadingTests.MINIMAL_TEMPLATES;
import static org.egov.hcm.report.adapter.configfile.TemplateLoadingTests.REAL_TEMPLATES;
import static org.egov.hcm.report.adapter.configfile.TemplateLoadingTests.ROLE_MAPPING;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.OptionalInt;
import java.util.stream.Stream;
import org.egov.hcm.report.core.config.RoleAccess.HistoryVisibility;
import org.egov.hcm.report.core.config.TemplateCatalog.Template;
import org.egov.hcm.report.model.Feature;
import org.egov.hcm.report.port.ConfigPort;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;

class RoleMappingTests {

    @TempDir
    Path dir;

    @Test
    void realFilesLoadEveryRole() {
        ConfigPort config = TemplateLoadingTests.real();
        assertThat(Stream.of("NATIONAL_SUPERVISOR", "PROVINCIAL_SUPERVISOR", "DISTRICT_SUPERVISOR",
                "HEALTH_FACILITY_SUPERVISOR", "WAREHOUSE_MANAGER", "TEAM_SUPERVISOR", "PROXIMITY_SUPERVISOR",
                "CAMPAIGN_SUPERVISOR")).allSatisfy(role -> assertThat(config.role(role)).isPresent());
        assertThat(config.role("DISTRICT_SUPERVISOR").orElseThrow().historyVisibility()).isEqualTo(HistoryVisibility.SCOPE);
        assertThat(config.role("NATIONAL_SUPERVISOR").orElseThrow().features()).contains(Feature.AUDIT);
        assertThat(config.templatesFor("NATIONAL_SUPERVISOR")).hasSize(23).allMatch(Template::enabled);
        assertThat(config.templatesFor("WAREHOUSE_MANAGER")).extracting(Template::code)
                .containsExactlyInAnyOrder("STOCK_MOVEMENTS", "STOCK_TRANSACTIONS", "STOCK_RECONCILIATION");
        assertThat(config.limits().previewSampleRows()).isEqualTo(5);
        assertThat(config.limits().hardMaxRows()).isNull();
        assertThat(config.limits().downloadLinkLifetime()).isPositive();
    }

    @Test
    void levelLookupFollowsTheHierarchyOrder() {
        ConfigPort config = TemplateLoadingTests.real();
        assertThat(config.boundaryTypes()).first().isEqualTo("COUNTRY");
        assertThat(config.level("COUNTRY")).isEqualTo(OptionalInt.of(1));
        assertThat(config.level("DISTRICT")).isEqualTo(OptionalInt.of(3));
        assertThat(config.level("VILLAGE")).isEqualTo(OptionalInt.of(config.boundaryTypes().size()));
        assertThat(config.level("NOT_A_TYPE")).isEmpty();
        assertThat(config.level(null)).isEmpty();
    }

    @Test
    void templateAccessCanOnlyNarrowTheRoleMapping() {
        ConfigPort config = TemplateLoadingTests.minimal();
        assertThat(config.templatesFor("ROLE_A")).extracting(Template::code)
                .containsExactly("VISITS_BASE", "VISITS_PEOPLE", "VISITS_COMPUTED");
        assertThat(config.templatesFor("ROLE_B")).extracting(Template::code).containsExactly("VISITS_BASE");
    }

    @Test
    void unmappedRoleGetsNothing() {
        ConfigPort config = TemplateLoadingTests.minimal();
        assertThat(config.role("ROLE_UNKNOWN")).isEmpty();
        assertThat(config.templatesFor("ROLE_UNKNOWN")).isEmpty();
        assertThat(config.templatesFor(null)).isEmpty();
    }

    @Test
    void theDefaultEntryAppliesOnlyWhenNoRoleOfTheUserIsMapped() {
        ConfigPort config = TemplateLoadingTests.real();
        assertThat(config.roles(List.of("ROLE_UNKNOWN"))).singleElement().satisfies(access -> {
            assertThat(access.role()).isEqualTo("*");
            assertThat(config.level(access.scopeLevel())).isEqualTo(OptionalInt.of(config.boundaryTypes().size()));
            assertThat(access.personalData()).isFalse();
        });
        assertThat(config.templatesFor("*")).extracting(Template::code).containsExactly("COVERAGE_BY_BOUNDARY");
        assertThat(config.roles(List.of("ROLE_UNKNOWN", "*", "WAREHOUSE_MANAGER"))).extracting("role").containsExactly("WAREHOUSE_MANAGER");
        assertThat(config.roles(List.of())).isEmpty();
        assertThat(TemplateLoadingTests.minimal().roles(List.of("ROLE_UNKNOWN"))).isEmpty();
    }

    static Stream<Arguments> badRoleMappings() {
        String ok = "\"historyVisibility\": \"OWN\", \"features\": []";
        return Stream.of(
                Arguments.of("[{\"role\": \"R\", \"scopeLevel\": \"GALAXY\", \"templates\": [\"*\"], \"personalData\": false, " + ok + "}]",
                        "role R: scopeLevel GALAXY is not in the boundary hierarchy"),
                Arguments.of("[{\"role\": \"R\", \"scopeLevel\": \"COUNTRY\", \"templates\": [\"GHOST\"], \"personalData\": false, " + ok + "}]",
                        "role R: unknown template GHOST"),
                Arguments.of("[{\"role\": \"R\", \"scopeLevel\": \"COUNTRY\", \"templates\": [\"*\", \"VISITS_BASE\"], \"personalData\": false, " + ok + "}]",
                        "role R: * must be the only template entry"),
                Arguments.of("[{\"role\": \"R\", \"scopeLevel\": \"COUNTRY\", \"templates\": [], \"personalData\": false, " + ok + "},"
                        + "{\"role\": \"R\", \"scopeLevel\": \"COUNTRY\", \"templates\": [], \"personalData\": false, " + ok + "}]",
                        "role R: duplicate"),
                Arguments.of("[{\"role\": \"R\", \"scopeLevel\": \"COUNTRY\", \"templates\": [], \"personalData\": false, "
                        + "\"historyVisibility\": \"OWN\", \"features\": [\"TELEPORT\"]}]", "[0].features[0]: wrong type or value"),
                Arguments.of("[{\"role\": \"R\", \"scopeLevel\": \"COUNTRY\", \"templates\": [], \"personalData\": false, "
                        + "\"historyVisibility\": \"EVERYONE\", \"features\": []}]", "[0].historyVisibility: wrong type or value"),
                Arguments.of("[{\"role\": \"R\", \"scopeLevel\": \"COUNTRY\", \"templates\": [], \"personalData\": false, \"tier\": 1, " + ok + "}]",
                        "[0].tier: unknown field tier"),
                Arguments.of("[{\"role\": \"R\", \"scopeLevel\": \"COUNTRY\", \"templates\": [], " + ok + "}]",
                        "Missing required creator property 'personalData'"));
    }

    static Stream<Arguments> nullRoleFields() {
        String valid = "{\"role\": \"R\", \"scopeLevel\": \"COUNTRY\", \"templates\": [], \"personalData\": false, "
                + "\"historyVisibility\": \"OWN\", \"features\": []}";
        return Stream.of(
                Arguments.of(valid.replace("\"role\": \"R\"", "\"role\": null"), "a role has no code"),
                Arguments.of(valid.replace("\"COUNTRY\"", "null"), "role R: scopeLevel must not be null"),
                Arguments.of(valid.replace("\"templates\": []", "\"templates\": null"), "role R: templates must not be null"),
                Arguments.of(valid.replace("false", "null"), "role R: personalData must not be null"),
                Arguments.of(valid.replace("\"OWN\"", "null"), "role R: historyVisibility must not be null"),
                Arguments.of(valid.replace("\"features\": []", "\"features\": null"), "role R: features must not be null"));
    }

    @ParameterizedTest(name = "{1}")
    @MethodSource("nullRoleFields")
    void explicitNullInRoleMappingStopsLoading(String record, String expected) throws IOException {
        Path roles = Files.writeString(dir.resolve("roles.json"), "[" + record + "]");
        assertThatThrownBy(() -> new ConfigFileAdapter(MINIMAL_TEMPLATES, roles.toString(), LIMITS, HIERARCHY))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageStartingWith("report.config.role-mapping-file")
                .hasMessageContaining(expected);
    }

    @Test
    void emptyAccessRolesDeniesEveryRole() throws IOException {
        ConfigPort config = TemplateLoadingTests.load(dir,
                root -> TemplateLoadingTests.obj(root, "/templates/0").putObject("access").putArray("roles"));
        assertThat(config.templatesFor("ROLE_A")).extracting(Template::code).containsExactly("VISITS_PEOPLE");
        assertThat(config.templatesFor("ROLE_B")).isEmpty();
    }

    @Test
    void minBoundaryLevelDeeperThanTheHierarchyStopsLoading() throws IOException {
        assertThat(TemplateLoadingTests.load(dir, root -> TemplateLoadingTests.obj(root, "/templates/0")
                .putObject("access").put("minBoundaryLevel", 6)).template("VISITS_BASE")).isPresent();
        assertThatThrownBy(() -> TemplateLoadingTests.load(dir, root -> TemplateLoadingTests.obj(root, "/templates/0")
                .putObject("access").put("minBoundaryLevel", 7)))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageStartingWith("report.config.templates-file")
                .hasMessageContaining("template VISITS_BASE: access.minBoundaryLevel is deeper than the boundary hierarchy");
    }

    @ParameterizedTest(name = "{1}")
    @MethodSource("badRoleMappings")
    void badRoleMappingStopsLoading(String content, String expected) throws IOException {
        Path roles = Files.writeString(dir.resolve("roles.json"), content);
        assertThatThrownBy(() -> new ConfigFileAdapter(MINIMAL_TEMPLATES, roles.toString(), LIMITS, HIERARCHY))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageStartingWith("report.config.role-mapping-file")
                .hasMessageContaining(expected);
    }

    static Stream<Arguments> badLimits() {
        return Stream.of(
                Arguments.of("[{\"warnRows\": 0, \"previewSampleRows\": 5, \"downloadLinkLifetime\": \"PT1M\", \"runExecutorThreads\": 1}]",
                        "warnRows must be positive"),
                Arguments.of("[{\"warnRows\": 10, \"hardMaxRows\": 9, \"previewSampleRows\": 5, \"downloadLinkLifetime\": \"PT1M\", \"runExecutorThreads\": 1}]",
                        "hardMaxRows must not be below warnRows"),
                Arguments.of("[{\"warnRows\": 10, \"previewSampleRows\": 0, \"downloadLinkLifetime\": \"PT1M\", \"runExecutorThreads\": 1}]",
                        "previewSampleRows must be positive"),
                Arguments.of("[{\"warnRows\": 10, \"previewSampleRows\": 5, \"downloadLinkLifetime\": \"PT0S\", \"runExecutorThreads\": 1}]",
                        "downloadLinkLifetime must be positive"),
                Arguments.of("[{\"warnRows\": 10, \"previewSampleRows\": 5, \"downloadLinkLifetime\": \"PT1M\", \"runExecutorThreads\": -1}]",
                        "runExecutorThreads must be positive"),
                Arguments.of("[]", "must hold exactly one record"));
    }

    @ParameterizedTest(name = "{1}")
    @MethodSource("badLimits")
    void badLimitsStopLoading(String content, String expected) throws IOException {
        Path limits = Files.writeString(dir.resolve("limits.json"), content);
        assertThatThrownBy(() -> new ConfigFileAdapter(MINIMAL_TEMPLATES, MINIMAL_ROLES, limits.toString(), HIERARCHY))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageStartingWith("report.config.limits-file")
                .hasMessageContaining(expected);
    }

    @Test
    void hardMaxRowsMayBeSet() throws IOException {
        Path limits = Files.writeString(dir.resolve("limits.json"),
                "[{\"warnRows\": 10, \"hardMaxRows\": 10, \"previewSampleRows\": 5, \"downloadLinkLifetime\": \"PT1M\", \"runExecutorThreads\": 1}]");
        ConfigPort config = new ConfigFileAdapter(MINIMAL_TEMPLATES, MINIMAL_ROLES, limits.toString(), HIERARCHY);
        assertThat(config.limits().hardMaxRows()).isEqualTo(10);
        assertThat(config.limits().downloadLinkLifetime()).isEqualTo(Duration.ofMinutes(1));
    }

    static Stream<Arguments> badHierarchies() {
        return Stream.of(
                Arguments.of("[{\"hierarchyType\": \"H\", \"boundaryTypes\": [], \"topLevelNames\": [\"A\"]}]", "boundaryTypes is empty"),
                Arguments.of("[{\"hierarchyType\": \"H\", \"boundaryTypes\": [\"A\", \"A\"], \"topLevelNames\": [\"A\"]}]", "boundaryTypes has a duplicate"),
                Arguments.of("[{\"hierarchyType\": \"H\", \"boundaryTypes\": [\"A\", \" \"], \"topLevelNames\": [\"A\"]}]", "boundaryTypes has a blank entry"),
                Arguments.of("[{\"hierarchyType\": \"H\", \"boundaryTypes\": [\"A\"], \"topLevelNames\": []}]", "topLevelNames is empty"),
                Arguments.of("[{\"hierarchyType\": \"H\", \"boundaryTypes\": [\"A\"], \"topLevelNames\": [\"A\"]}, {\"hierarchyType\": \"I\", \"boundaryTypes\": [\"B\"], \"topLevelNames\": [\"B\"]}]",
                        "must hold exactly one record"));
    }

    @ParameterizedTest(name = "{1}")
    @MethodSource("badHierarchies")
    void badHierarchyStopsLoading(String content, String expected) throws IOException {
        Path hierarchy = Files.writeString(dir.resolve("hierarchy.json"), content);
        assertThatThrownBy(() -> new ConfigFileAdapter(MINIMAL_TEMPLATES, MINIMAL_ROLES, LIMITS, hierarchy.toString()))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageStartingWith("report.config.boundary-hierarchy-file")
                .hasMessageContaining(expected);
    }

    @Test
    void unsetPathsStopLoading() {
        assertThatThrownBy(() -> new ConfigFileAdapter(REAL_TEMPLATES, "", LIMITS, HIERARCHY))
                .hasMessage("report.config.role-mapping-file is not set");
        assertThatThrownBy(() -> new ConfigFileAdapter(REAL_TEMPLATES, ROLE_MAPPING, null, HIERARCHY))
                .hasMessage("report.config.limits-file is not set");
        assertThatThrownBy(() -> new ConfigFileAdapter(REAL_TEMPLATES, ROLE_MAPPING, LIMITS, " "))
                .hasMessage("report.config.boundary-hierarchy-file is not set");
    }
}
