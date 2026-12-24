package org.egov.fieldwatch.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;
import org.egov.fieldwatch.TestRules;
import org.egov.fieldwatch.checks.Rule;
import org.egov.fieldwatch.config.Limits;
import org.junit.jupiter.api.Test;

/** The AI layer can be taken out, and it never sees more than the masked brief. */
class DetachableAiTest {
    @Test
    void noCheckFlagOrAlertNeedsTheAiLayer() throws IOException {
        Path root = Path.of("src/main/java/org/egov/fieldwatch");
        for (String part : List.of("checks", "engine", "store", "alerts", "auth", "config")) {
            try (Stream<Path> files = Files.walk(root.resolve(part))) {
                for (Path file : files.filter(f -> f.toString().endsWith(".java")).toList()) {
                    assertThat(Files.readString(file)).as(file.toString()).doesNotContain("fieldwatch.ai", "com.anthropic");
                }
            }
        }
    }

    @Test
    void theAiIsOffUnlessSomebodySwitchesItOn() throws IOException {
        assertThat(settings()).contains("fieldwatch.ai.enabled=${FIELDWATCH_AI_ENABLED:false}", "fieldwatch.agent.url=${FIELDWATCH_AGENT_URL:}",
                "fieldwatch.agent.show-flag-order=${FIELDWATCH_AGENT_SHOW_FLAG_ORDER:false}", "fieldwatch.learning.run-at-start=${FIELDWATCH_LEARNING_RUN_AT_START:false}");
    }

    private static List<String> settings() throws IOException {
        return Files.readAllLines(Path.of("src/main/resources/application.properties")).stream().filter(l -> l.startsWith("fieldwatch.")).toList();
    }

    @Test
    void smallCountsAreHiddenAndTheHighestValueIsLeftOut() throws IOException {
        Rule rule = TestRules.real("R-RATE-01").toBuilder().title("Title").build();
        RuleOptions.Option option = new RuleOptions.Option(RuleOptions.Kind.CHANGE_LIMIT, rule, "meaning", 20, 7, 987, 0, 12,
                Map.of("BULK_ENTRY", 11L, "GPS_ERROR", 1L), List.of(new RuleOptions.Limit(24, 9, 3, 0), new RuleOptions.Limit(26, 5, 4, 0)));
        String json = new ObjectMapper().setPropertyNamingStrategy(PropertyNamingStrategies.SNAKE_CASE)
                .writeValueAsString(MaskedBrief.of(1234, Map.of("C1", option)));
        assertThat(json).isEqualTo("{\"worker_days\":1230,\"options\":[{\"ref\":\"C1\",\"kind\":\"CHANGE_LIMIT\",\"title\":\"Title\",\"measures\":\"meaning\","
                + "\"limit_now\":20,\"typical\":7,\"confirmed\":0,\"dismissed\":12,\"dismissal_reasons\":{\"BULK_ENTRY\":11,\"GPS_ERROR\":\"under 5\"},"
                + "\"limits\":[{\"limit\":26,\"would_flag\":5,\"false_alarms_avoided\":\"under 5\",\"confirmed_kept\":0}]}]}");
    }

    /** Areas, supervisors and the counts per area stay in the engine. The AI only hears whether a limit suits every area, and how many may use it. */
    @Test
    void theBriefNamesNoAreaAndNoSupervisor() throws IOException {
        Rule rule = TestRules.real("R-RATE-01").toBuilder().title("Title").build();
        RuleOptions.AreaFacts area = new RuleOptions.AreaFacts("d7/b3/v9/", 4, 31, 2, 3, true, List.of(new RuleOptions.AreaOption(26, 17, 4, true)));
        RuleOptions.Option option = new RuleOptions.Option(RuleOptions.Kind.CHANGE_LIMIT, rule, 0, "meaning", 20, null, null, 4, 31,
                Map.of("THRESHOLD_TOO_STRICT", 31L), List.of(new RuleOptions.Limit(26, null, 17, 3, false)), new RuleOptions.Evidence(4, 31, 2, 3, List.of(area)));
        String json = new ObjectMapper().setPropertyNamingStrategy(PropertyNamingStrategies.SNAKE_CASE)
                .writeValueAsString(MaskedBrief.of(1234, Map.of("C1", option)));
        assertThat(json).doesNotContain("d7", "b3/", "v9", "supervisor", "unclear", "evidence", "\"areas\"")
                .contains("\"all_areas\":false", "\"areas_that_may_use_it\":\"under 5\"", "\"false_alarms_avoided\":17", "\"confirmed_kept\":\"under 5\"");
    }

    /** Only the AI agent talks to a model. The engine holds no model client, key or address, so no data can leave it except to the agent. */
    @Test
    void theEngineNeverTalksToAModelItself() throws IOException {
        try (Stream<Path> files = Files.walk(Path.of("src/main"))) {
            for (Path file : files.filter(Files::isRegularFile).toList()) {
                assertThat(Files.readString(file)).as(file.toString()).doesNotContain("com.anthropic", "anthropic.com", "ANTHROPIC_API_KEY", "openai.com");
            }
        }
        assertThat(Files.readString(Path.of("pom.xml"))).doesNotContain("anthropic");
    }

    /** Every engine setting, the AI's included, can be set from the environment, each by its own name, and none holds a secret. */
    @Test
    void everySettingComesFromTheEnvironment() throws IOException {
        List<String> lines = settings();
        assertThat(lines).isNotEmpty().allSatisfy(l -> assertThat(l).matches("[a-z.-]+=\\$\\{[A-Z_]+:?[^}]*}"));
        assertThat(lines.stream().map(l -> l.substring(l.indexOf("${"), l.indexOf(':', l.indexOf("${")))).toList()).doesNotHaveDuplicates();
        assertThat(lines).contains("fieldwatch.agent.token=${FIELDWATCH_AGENT_TOKEN:}");
    }

    /** The smallest group the AI may see can be raised, never lowered. */
    @Test
    void theSmallestCountCannotGoBelowFive() {
        Limits.Ai ai = Limits.current().ai();
        assertThat(ai.smallestCount()).isEqualTo(Limits.PRIVACY_FLOOR);
        assertThatThrownBy(() -> new Limits.Ai(4, 5, 60, 5, 12, 3, 2, Duration.ofSeconds(10), 40, 3, 700, Duration.ofMinutes(1), 10, 3, 50, 365, 3, 400,
                1.25, 20, 100, 5, 10, 2, 3, 32)).hasMessageContaining("never below 5");
    }
}
