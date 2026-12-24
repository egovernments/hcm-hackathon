package org.egov.hcm.report.adapter.anthropic;

import static com.github.tomakehurst.wiremock.client.WireMock.aResponse;
import static com.github.tomakehurst.wiremock.client.WireMock.matchingJsonPath;
import static com.github.tomakehurst.wiremock.client.WireMock.equalTo;
import static com.github.tomakehurst.wiremock.client.WireMock.post;
import static com.github.tomakehurst.wiremock.client.WireMock.postRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.urlPathEqualTo;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.tuple;

import com.github.tomakehurst.wiremock.WireMockServer;
import com.github.tomakehurst.wiremock.core.WireMockConfiguration;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import org.egov.hcm.report.adapter.anthropic.LlmSettings.Profile;
import org.egov.hcm.report.port.LlmPort.Attempt;
import org.egov.hcm.report.port.LlmPort.LlmException;
import org.egov.hcm.report.port.LlmPort.Reply;
import org.egov.hcm.report.port.LlmPort.Task;
import org.egov.hcm.report.port.LlmPort.Tool;
import org.egov.hcm.report.port.LlmPort.Usage;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class AnthropicLlmTests {

    static final List<Tool> TOOLS = List.of(new Tool("pick", "Pick one.", Map.of("name", Map.of("type", "string"))));
    static WireMockServer server;

    @BeforeAll
    static void start() {
        server = new WireMockServer(WireMockConfiguration.options().dynamicPort().bindAddress("127.0.0.1"));
        server.start();
    }

    @AfterAll
    static void stop() {
        server.stop();
    }

    @BeforeEach
    void reset() {
        server.resetAll();
    }

    static AnthropicLlm llm(String key, String fallback) {
        Profile profile = new Profile("model-a", fallback, "low", 1000, Duration.ofSeconds(2), 0);
        return new AnthropicLlm(new LlmSettings(key, server.baseUrl(), Map.of(Task.CHAT, profile, Task.WORDING, profile)), JsonMapper.shared());
    }

    static void answers(String model, int status, String stop, String content) {
        server.stubFor(post(urlPathEqualTo("/v1/messages")).withRequestBody(matchingJsonPath("$.model", equalTo(model)))
                .willReturn(aResponse().withStatus(status).withHeader("Content-Type", "application/json").withBody(status != 200
                        ? "{\"type\":\"error\",\"error\":{\"type\":\"overloaded_error\",\"message\":\"busy\"}}"
                        : """
                        {"id":"msg_1","type":"message","role":"assistant","model":"%s","content":[%s],"stop_reason":"%s","stop_sequence":null,
                         "usage":{"input_tokens":12,"output_tokens":3,"cache_read_input_tokens":40,"cache_creation_input_tokens":7}}""".formatted(model, content, stop))));
    }

    static final String CALL = "{\"type\":\"tool_use\",\"id\":\"toolu_1\",\"name\":\"pick\",\"input\":{\"name\":\"x\"}}";

    @Test
    void aToolCallIsStrictAndReturned() {
        answers("model-a", 200, "tool_use", CALL);
        Reply reply = llm("test-key", null).ask(Task.CHAT, "system text", "user text", TOOLS);
        assertThat(reply.tool()).isEqualTo("pick");
        assertThat(reply.input().get("name").asString()).isEqualTo("x");
        assertThat(reply.usage()).isEqualTo(new Usage("model-a", 12, 3, 40, 7, false));
        server.verify(postRequestedFor(urlPathEqualTo("/v1/messages")).withHeader("Authorization", equalTo("Bearer test-key"))
                .withRequestBody(matchingJsonPath("$.tools[0].strict", equalTo("true")))
                .withRequestBody(matchingJsonPath("$.tools[0].input_schema.additionalProperties", equalTo("false")))
                .withRequestBody(matchingJsonPath("$.tools[0].input_schema.required[0]", equalTo("name")))
                .withRequestBody(matchingJsonPath("$.tools[0].input_schema.properties.name.type", equalTo("string")))
                .withRequestBody(matchingJsonPath("$.tool_choice.disable_parallel_tool_use", equalTo("true")))
                .withRequestBody(matchingJsonPath("$.output_config.effort", equalTo("low")))
                .withRequestBody(matchingJsonPath("$.system[0].cache_control.type", equalTo("ephemeral"))));
    }

    @Test
    void aFailureOrRefusalGoesToTheFallbackModel() {
        answers("model-b", 200, "tool_use", CALL);
        answers("model-a", 529, null, null);
        assertThat(llm("test-key", "model-b").ask(Task.CHAT, "s", "u", TOOLS).model()).isEqualTo("model-b");
        for (String stop : List.of("refusal", "max_tokens", "schema_enforcement_failed")) {
            answers("model-a", 200, stop, CALL);
            assertThat(llm("test-key", "model-b").ask(Task.CHAT, "s", "u", TOOLS).model()).isEqualTo("model-b");
            assertThatThrownBy(() -> llm("test-key", "").ask(Task.CHAT, "s", "u", TOOLS)).isInstanceOf(LlmException.class)
                    .hasMessage("STOPPED_" + stop);
        }
    }

    @Test
    void anErrorCarriesNoDetailOfTheRequestAndNoKeyMeansUnavailable() {
        answers("model-a", 401, null, null);
        assertThatThrownBy(() -> llm("test-key", null).ask(Task.CHAT, "s", "u", TOOLS)).hasMessage("HTTP_401").hasNoCause();
        assertThat(llm("", null).available()).isFalse();
        assertThatThrownBy(() -> llm(null, null).ask(Task.CHAT, "s", "u", TOOLS)).isInstanceOf(LlmException.class);
        assertThat(new LlmSettings("test-key", null, Map.of()).toString()).doesNotContain("test-key");
    }

    @Test
    void plainTextIsReturnedWhenNoToolIsOffered() {
        answers("model-a", 200, "end_turn", "{\"type\":\"text\",\"text\":\"A sentence.\",\"citations\":null}");
        Reply reply = llm("test-key", null).ask(Task.WORDING, "s", "u", List.of());
        assertThat(reply.tool()).isNull();
        assertThat(reply.text()).isEqualTo("A sentence.");
    }

    @Test
    void eachAttemptKeepsItsOwnModelTokensAndError() {
        answers("model-a", 200, "refusal", CALL);
        answers("model-b", 200, "tool_use", CALL);
        Reply reply = llm("test-key", "model-b").ask(Task.CHAT, "s", "u", TOOLS);
        assertThat(reply.attempts()).extracting(Attempt::usage)
                .containsExactly(new Usage("model-a", 12, 3, 40, 7, false), new Usage("model-b", 12, 3, 40, 7, true));
        assertThat(reply.attempts()).extracting(Attempt::error).containsExactly("STOPPED_refusal", null);
        assertThat(reply.usage()).isEqualTo(new Usage("model-b", 24, 6, 80, 14, true));
        answers("model-b", 529, null, null);
        assertThatThrownBy(() -> llm("test-key", "model-b").ask(Task.CHAT, "s", "u", TOOLS)).isInstanceOfSatisfying(LlmException.class,
                e -> assertThat(e.attempts()).extracting(Attempt::usage, Attempt::error).containsExactly(
                        tuple(new Usage("model-a", 12, 3, 40, 7, false), "STOPPED_refusal"),
                        tuple(new Usage("model-b", 0, 0, 0, 0, true), "HTTP_529")));
    }
}
