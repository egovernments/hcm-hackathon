package org.egov.fieldwatch.ai;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;
import org.egov.fieldwatch.TestRules;
import org.egov.fieldwatch.TestSettings;
import org.egov.fieldwatch.checks.Rule;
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
    void theAiIsOffUnlessSomebodySwitchesItOn() {
        assertThat(TestSettings.get("fieldwatch.ai.enabled", String.class)).isEqualTo("${FIELDWATCH_AI_ENABLED:false}");
        assertThat(TestSettings.get("fieldwatch.agent.url", String.class)).isEqualTo("${FIELDWATCH_AGENT_URL:}");
        assertThat(TestSettings.get("fieldwatch.agent.show-flag-order", String.class)).isEqualTo("${FIELDWATCH_AGENT_SHOW_FLAG_ORDER:false}");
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

    /** Every AI setting can be set from the environment, and none holds a secret. */
    @Test
    void everyAiSettingComesFromTheEnvironment() throws IOException {
        List<String> lines = Files.readAllLines(Path.of("src/main/resources/application.properties")).stream()
                .filter(l -> l.startsWith("fieldwatch.ai.") || l.startsWith("fieldwatch.agent.") || l.startsWith("fieldwatch.ask.")).toList();
        assertThat(lines).isNotEmpty().allSatisfy(l -> assertThat(l).matches("[a-z.-]+=\\$\\{[A-Z_]+:?[^}]*}"));
        assertThat(TestSettings.get("fieldwatch.agent.token", String.class)).isEqualTo("${FIELDWATCH_AGENT_TOKEN:}");
    }
}
