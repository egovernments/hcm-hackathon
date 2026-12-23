package org.egov.fieldwatch.agent.model;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.anthropic.client.okhttp.AnthropicOkHttpClient;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import org.egov.fieldwatch.agent.config.AgentProperties;
import org.egov.fieldwatch.agent.config.AgentProperties.Provider;
import org.egov.fieldwatch.agent.web.models.Contract;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/** Both providers against a made-up server on this computer, so the real formats are used without a key. */
class ChatModelsTest {
    private static final String TEXT = "{\"assessments\":[{\"ref\":\"F1\",\"priority\":\"FIRST\",\"because\":[\"HIGH_SEVERITY\"]}]}";
    private final ObjectMapper json = new ObjectMapper();
    private HttpServer server;
    private int status = 200;
    private int calls;
    private String answer;
    private JsonNode request;

    @BeforeEach
    void start() throws IOException {
        server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.createContext("/", exchange -> {
            calls++;
            request = json.readTree(exchange.getRequestBody());
            byte[] body = answer.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", answer.startsWith("event") ? "text/event-stream" : "application/json");
            exchange.sendResponseHeaders(status, body.length);
            exchange.getResponseBody().write(body);
            exchange.close();
        });
        server.start();
    }

    @AfterEach
    void stop() {
        server.stop(0);
    }

    static AgentProperties.Model settings(Provider provider, String name, String ownUrl, String claudeUrl) {
        return new AgentProperties.Model(provider, name, "medium", Duration.ofSeconds(5), Duration.ofSeconds(5), true,
                new AgentProperties.Claude("made-up-key", claudeUrl, List.of("api.anthropic.com"), "claude-opus-5-5", 32_000),
                new AgentProperties.Own(ownUrl, "qwen3.5:9b", 4000));
    }

    private AgentProperties.Model settings(Provider provider, String url) {
        return settings(provider, "claude-opus-5-5", url, "https://api.anthropic.com");
    }

    private String url() {
        return "http://localhost:" + server.getAddress().getPort();
    }

    private ChatModel claude() {
        return new ClaudeChat(settings(Provider.CLAUDE, ""), () -> AnthropicOkHttpClient.builder().apiKey("made-up").baseUrl(url()).maxRetries(0).build());
    }

    private String stream(String text, String stop) throws IOException {
        return event("message_start", "{\"type\":\"message_start\",\"message\":{\"id\":\"m\",\"type\":\"message\",\"role\":\"assistant\","
                + "\"model\":\"claude-opus-5-5\",\"content\":[],\"stop_reason\":null,\"stop_sequence\":null,\"usage\":{\"input_tokens\":11,\"output_tokens\":1}}}")
                + event("content_block_start", "{\"type\":\"content_block_start\",\"index\":0,\"content_block\":{\"type\":\"text\",\"text\":\"\",\"citations\":null}}")
                + event("content_block_delta", "{\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":" + json.writeValueAsString(text) + "}}")
                + event("content_block_stop", "{\"type\":\"content_block_stop\",\"index\":0}")
                + event("message_delta", "{\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"" + stop + "\",\"stop_sequence\":null},\"usage\":{\"output_tokens\":22}}")
                + event("message_stop", "{\"type\":\"message_stop\"}");
    }

    private static String event(String name, String data) {
        return "event: " + name + "\ndata: " + data + "\n\n";
    }

    private int statusOf(ChatModel model) {
        return catchThrowableOfType(AgentException.class, () -> model.ask(Contract.Assessments.class, "i", "d")).status();
    }

    @Test
    void claudeAnswersInTheFixedFormat() throws IOException {
        answer = stream(TEXT, "end_turn");
        assertThat(claude().ask(Contract.Assessments.class, "the instructions", "the data").value().assessments()).singleElement()
                .satisfies(a -> assertThat(a.priority()).isEqualTo(Contract.Priority.FIRST));
        assertThat(request.path("messages").toString()).contains("the data");
        assertThat(request.path("output_config").path("format").toString()).contains("priority", "MANY_NEARBY");
        assertThat(request.at("/output_config/format/schema/properties/assessments/items/properties").fieldNames()).toIterable()
                .as("the flag is named before it is judged").containsExactly("ref", "priority", "because");
        answer = stream("{\"advice\":[]}", "end_turn");
        assertThat(claude().ask(Contract.DayAdvice.class, "i", "d").value().advice()).isEmpty();
        answer = stream("{\"rules\":[]}", "end_turn");
        assertThat(claude().ask(Contract.RuleChoices.class, "i", "d").value().rules()).isEmpty();
    }

    @Test
    void claudesErrorsSayWhetherTryingAgainHelps() throws IOException {
        answer = stream(TEXT, "refusal");
        assertThat(statusOf(claude())).isEqualTo(422);
        answer = stream(TEXT, "max_tokens");
        assertThat(statusOf(claude())).isEqualTo(502);
        answer = "{\"type\":\"error\",\"error\":{\"type\":\"x\",\"message\":\"x\"}}";
        for (int passing : new int[] {429, 500, 529}) {
            status = passing;
            calls = 0;
            assertThat(statusOf(claude())).isEqualTo(503);
            assertThat(calls).as("the engine tries again, not the agent").isEqualTo(1);
        }
        for (int lasting : new int[] {400, 401, 403}) {
            status = lasting;
            assertThat(statusOf(claude())).isEqualTo(422);
        }
    }

    @Test
    void ourOwnModelGetsTheSchema() throws IOException {
        ObjectMapper ofTheService = json.copy().setPropertyNamingStrategy(PropertyNamingStrategies.SNAKE_CASE);
        OwnChat own = new OwnChat(settings(Provider.OWN, url() + "/"), ofTheService);
        answer = "{\"choices\":[{\"message\":{\"content\":" + json.writeValueAsString(TEXT) + "}}]}";
        assertThat(own.ask(Contract.Assessments.class, "i", "d").value().assessments()).hasSize(1);
        JsonNode item = request.at("/response_format/json_schema/schema/properties/assessments/items");
        assertThat(item.path("required").toString()).isEqualTo("[\"ref\",\"priority\",\"because\"]");
        assertThat(item.at("/properties/priority/enum").toString()).isEqualTo("[\"FIRST\",\"NORMAL\",\"LATER\"]");
        // The fields come back by the names that were asked for, also those of two words.
        own.ask(Contract.Lookup.class, "i", "d");
        assertThat(request.at("/response_format/json_schema/schema/properties").has("daysAgo")).isTrue();
        answer = "{\"choices\":[{\"message\":{\"content\":" + json.writeValueAsString("{\"daysAgo\":7,\"countOnly\":true}") + "}}]}";
        Contract.Lookup lookup = own.ask(Contract.Lookup.class, "i", "d").value();
        assertThat(lookup.daysAgo()).isEqualTo(7);
        assertThat(lookup.countOnly()).isTrue();
        for (String bad : new String[] {"", "no json", "null"}) {
            answer = "{\"choices\":[{\"message\":{\"content\":" + json.writeValueAsString(bad) + "}}]}";
            assertThat(statusOf(own)).as(bad).isEqualTo(502);
        }
        status = 500;
        assertThat(statusOf(own)).isEqualTo(503);
        server.stop(0);
        assertThat(statusOf(own)).isEqualTo(503);
    }

    @Test
    void withoutANameEachProviderHasItsUsualModel() {
        assertThat(settings(Provider.OWN, "", url(), "https://api.anthropic.com").chosen()).isEqualTo("qwen3.5:9b");
        assertThat(settings(Provider.CLAUDE, null, "", "https://api.anthropic.com").chosen()).isEqualTo("claude-opus-5-5");
        assertThat(settings(Provider.CLAUDE, " claude-sonnet-5-5 ", "", "https://api.anthropic.com").chosen()).isEqualTo("claude-sonnet-5-5");
    }

    @Test
    void anAddressOutsideOurNetworkGetsNothing() {
        assertThat(statusOf(new OwnChat(settings(Provider.OWN, "https://8.8.8.8"), json))).isEqualTo(422);
        assertThatThrownBy(() -> new OwnChat(settings(Provider.OWN, ""), json)).isInstanceOf(IllegalStateException.class);
    }

    @Test
    void claudeSaysWhichModelAnsweredAndHowLarge() throws IOException {
        answer = stream(TEXT, "end_turn");
        ChatModel.Answer<Contract.Assessments> got = claude().ask(Contract.Assessments.class, "i", "d");
        assertThat(got.model()).isEqualTo("claude-opus-5-5");
        assertThat(got.inputTokens()).isEqualTo(11);
        assertThat(got.outputTokens()).isEqualTo(22);
    }

    /** The address cannot be moved by another environment variable: only https and an allowed host. */
    @Test
    void claudeOnlyGoesToAnAllowedHttpsHost() {
        for (String bad : new String[] {"http://api.anthropic.com", "https://example.com", "https://api.anthropic.com.example.com", "", "not a url"}) {
            assertThatThrownBy(() -> new ClaudeChat(settings(Provider.CLAUDE, "m", "", bad))).as(bad).isInstanceOf(RuntimeException.class);
        }
        assertThat(new ClaudeChat(settings(Provider.CLAUDE, "m", "", "https://API.anthropic.com")).ready()).isTrue();
    }

    @Test
    void withoutAKeyClaudeIsNotReadyAndSendsNothing() {
        AgentProperties.Model s = settings(Provider.CLAUDE, "claude-opus-5-5", "", "https://api.anthropic.com");
        AgentProperties.Model noKey = new AgentProperties.Model(s.provider(), s.name(), s.effort(), s.timeout(), s.connectTimeout(), true,
                new AgentProperties.Claude(" ", s.claude().url(), s.claude().hosts(), s.claude().model(), s.claude().maxTokens()), s.own());
        ClaudeChat claude = new ClaudeChat(noKey, () -> AnthropicOkHttpClient.builder().apiKey("x").baseUrl(url()).maxRetries(0).build());
        assertThat(claude.ready()).isFalse();
        assertThat(statusOf(claude)).isEqualTo(422);
        assertThat(calls).isZero();
    }

    @Test
    void ourOwnModelSaysHowLarge() throws IOException {
        answer = "{\"choices\":[{\"message\":{\"content\":" + json.writeValueAsString(TEXT) + "}}],\"usage\":{\"prompt_tokens\":7,\"completion_tokens\":3}}";
        ChatModel.Answer<Contract.Assessments> got = new OwnChat(settings(Provider.OWN, url()), json).ask(Contract.Assessments.class, "i", "d");
        assertThat(got.inputTokens()).isEqualTo(7);
        assertThat(got.outputTokens()).isEqualTo(3);
    }
}
