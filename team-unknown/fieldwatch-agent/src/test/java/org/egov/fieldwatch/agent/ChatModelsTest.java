package org.egov.fieldwatch.agent;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.anthropic.client.okhttp.AnthropicOkHttpClient;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import org.egov.fieldwatch.agent.AgentProperties.Provider;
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

    private AgentProperties.Model settings(Provider provider, String url) {
        return new AgentProperties.Model(provider, "claude-opus-5-5", url, "medium", Duration.ofSeconds(5));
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
        assertThat(claude().ask(Contract.Assessments.class, "the instructions", "the data").assessments()).singleElement()
                .satisfies(a -> assertThat(a.priority()).isEqualTo(Contract.Priority.FIRST));
        assertThat(request.path("messages").toString()).contains("the data");
        assertThat(request.path("output_config").path("format").toString()).contains("priority", "MANY_NEARBY");
        assertThat(request.at("/output_config/format/schema/properties/assessments/items/properties").fieldNames()).toIterable()
                .as("the flag is named before it is judged").containsExactly("ref", "priority", "because");
        answer = stream("{\"advice\":[]}", "end_turn");
        assertThat(claude().ask(Contract.DayAdvice.class, "i", "d").advice()).isEmpty();
        answer = stream("{\"rules\":[]}", "end_turn");
        assertThat(claude().ask(Contract.RuleChoices.class, "i", "d").rules()).isEmpty();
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
        OwnChat own = new OwnChat(settings(Provider.OWN, url() + "/"), json);
        answer = "{\"choices\":[{\"message\":{\"content\":" + json.writeValueAsString(TEXT) + "}}]}";
        assertThat(own.ask(Contract.Assessments.class, "i", "d").assessments()).hasSize(1);
        JsonNode item = request.at("/response_format/json_schema/schema/properties/assessments/items");
        assertThat(item.path("required").toString()).isEqualTo("[\"ref\",\"priority\",\"because\"]");
        assertThat(item.at("/properties/priority/enum").toString()).isEqualTo("[\"FIRST\",\"NORMAL\",\"LATER\"]");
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
        assertThat(new AgentProperties.Model(Provider.OWN, "", url(), "medium", Duration.ofSeconds(5)).name()).isEqualTo("qwen3.5:9b");
        assertThat(new AgentProperties.Model(Provider.CLAUDE, null, "", "medium", Duration.ofSeconds(5)).name()).isEqualTo("claude-opus-5-5");
    }

    @Test
    void anAddressOutsideOurNetworkGetsNothing() {
        assertThat(statusOf(new OwnChat(settings(Provider.OWN, "https://8.8.8.8"), json))).isEqualTo(422);
        assertThatThrownBy(() -> new OwnChat(settings(Provider.OWN, ""), json)).isInstanceOf(IllegalStateException.class);
    }
}
