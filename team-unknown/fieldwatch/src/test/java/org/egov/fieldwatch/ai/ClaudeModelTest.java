package org.egov.fieldwatch.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.anthropic.client.okhttp.AnthropicOkHttpClient;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/** Talks to a made-up Claude on this computer, so the real request and answer formats are used without a key. */
class ClaudeModelTest {
    private static final String INSIGHT = """
            {"insights":[{"type":"FREQUENT","title":"t","summary":"s","likelyCause":"c","suggestedAction":"a","coaching":"k",
            "confidence":"HIGH","flags":["F1","F2"],"supervisor":null}]}""";
    private static final AiProperties SETTINGS = new AiProperties(true, false, "claude-opus-5-6", "medium", 1, 30, 300, true);
    private final ObjectMapper mapper = new ObjectMapper();
    private HttpServer server;
    private int status = 200;
    private String answer;
    private JsonNode request;
    private String betas;
    private int calls;
    private long delayMs;

    @BeforeEach
    void start() throws IOException {
        server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.createContext("/", exchange -> {
            request = mapper.readTree(exchange.getRequestBody());
            betas = String.join(",", exchange.getRequestHeaders().get("anthropic-beta"));
            calls++;
            byte[] body = answer.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", status == 200 ? "text/event-stream" : "application/json");
            exchange.sendResponseHeaders(status, body.length);
            exchange.getResponseBody().write(body, 0, body.length / 2);
            exchange.getResponseBody().flush();
            pause(delayMs);
            exchange.getResponseBody().write(body, body.length / 2, body.length - body.length / 2);
            exchange.close();
        });
        server.start();
    }

    @AfterEach
    void stop() {
        server.stop(0);
    }

    private Claude claude() {
        String url = "http://localhost:" + server.getAddress().getPort();
        return new Claude(() -> AnthropicOkHttpClient.builder().apiKey("made-up").baseUrl(url).build());
    }

    private ClaudeModel model() {
        return new ClaudeModel(SETTINGS, claude());
    }

    private String stream(String text, String stop) throws IOException {
        return event("message_start", "{\"type\":\"message_start\",\"message\":{\"id\":\"m\",\"type\":\"message\",\"role\":\"assistant\","
                + "\"model\":\"claude-opus-5-6\",\"content\":[],\"stop_reason\":null,\"stop_sequence\":null,\"usage\":{\"input_tokens\":11,\"output_tokens\":1}}}")
                + event("content_block_start", "{\"type\":\"content_block_start\",\"index\":0,\"content_block\":{\"type\":\"text\",\"text\":\"\",\"citations\":null}}")
                + event("content_block_delta", "{\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":"
                + mapper.writeValueAsString(text) + "}}")
                + event("content_block_stop", "{\"type\":\"content_block_stop\",\"index\":0}")
                + event("message_delta", "{\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"" + stop + "\",\"stop_sequence\":null},\"usage\":{\"output_tokens\":22}}")
                + event("message_stop", "{\"type\":\"message_stop\"}");
    }

    private static String event(String name, String data) {
        return "event: " + name + "\ndata: " + data + "\n\n";
    }

    @Test
    void sendsTheFactsAndReadsTheFixedFormat() throws IOException {
        answer = stream(INSIGHT, "end_turn");
        InsightModel.Answer result = model().analyse("the instructions", "the facts");

        assertThat(result.reply().insights()).singleElement().satisfies(i -> {
            assertThat(i.type()).isEqualTo(Reply.Type.FREQUENT);
            assertThat(i.flags()).containsExactly("F1", "F2");
            assertThat(i.supervisor()).isEmpty();
        });
        assertThat(result.inputTokens()).isEqualTo(11);
        assertThat(result.outputTokens()).isEqualTo(22);
        assertThat(request.path("model").asText()).isEqualTo("claude-opus-5-6");
        assertThat(request.path("system").asText()).isEqualTo("the instructions");
        assertThat(request.path("messages").toString()).contains("the facts");
        assertThat(request.path("output_config").path("effort").asText()).isEqualTo("medium");
        assertThat(request.path("output_config").path("format").path("type").asText()).isEqualTo("json_schema");
        assertThat(request.path("fallbacks").asText()).isEqualTo("default");
        assertThat(betas).contains("server-side-fallback-2026-07-01");
    }

    @Test
    void anUnfinishedOrDeclinedAnswerIsNotUsed() throws IOException {
        for (String stop : new String[] {"refusal", "max_tokens", "schema_enforcement_failed"}) {
            answer = stream("{\"insights\":[", stop);
            assertThatThrownBy(() -> model().analyse("i", "f")).as(stop).isInstanceOf(InsightModel.Unavailable.class);
        }
        answer = stream("not json", "end_turn");
        assertThatThrownBy(() -> model().analyse("i", "f")).isInstanceOf(InsightModel.Unavailable.class);
    }

    @Test
    void anErrorSaysOnlyItsNumber() {
        status = 401;
        answer = "{\"type\":\"error\",\"error\":{\"type\":\"authentication_error\",\"message\":\"secret detail\"}}";
        assertThatThrownBy(() -> model().analyse("i", "f")).isInstanceOf(InsightModel.Unavailable.class)
                .hasMessage("Claude answered with error 401");
    }

    private static void pause(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    @Test
    void theWordingOfAFlagUsesLittleEffortAndOneTry() throws IOException {
        answer = stream("{\"text\":\"24 deliveries.\"}", "end_turn");
        assertThat(new ClaudeWording(SETTINGS, claude()).word("i", "f").text()).isEqualTo("24 deliveries.");
        assertThat(request.path("output_config").path("effort").asText()).isEqualTo("low");

        status = 500;
        answer = "{}";
        calls = 0;
        assertThatThrownBy(() -> new ClaudeWording(SETTINGS, claude()).word("i", "f")).isInstanceOf(InsightModel.Unavailable.class);
        assertThat(calls).isEqualTo(1);
    }

    @Test
    void anAnswerThatStopsHalfwayIsGivenUpInTime() throws IOException {
        answer = stream("{\"text\":\"24 deliveries.\"}", "end_turn");
        delayMs = 3_000;
        Claude.Settings quick = new Claude.Settings("m", "low", 100, Duration.ofMillis(500), 0);
        long start = System.nanoTime();
        assertThatThrownBy(() -> claude().ask(WordingModel.Text.class, "i", "f", quick)).isInstanceOf(InsightModel.Unavailable.class);
        assertThat(Duration.ofNanos(System.nanoTime() - start)).isLessThan(Duration.ofMillis(2_500));
    }
}
