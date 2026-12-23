package org.egov.fieldwatch.agent;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.yaml.snakeyaml.Yaml;

/** The service against the examples of openapi.yaml, with a made-up model. */
@SpringBootTest(properties = {"agent.tokens=one:" + AgentApiTest.ONE + ", two:" + AgentApiTest.TWO + ",three:" + AgentApiTest.THREE, "agent.calls-per-minute=20", "agent.model.url=http://localhost:1"})
@AutoConfigureMockMvc
class AgentApiTest {
    static final String ONE = "made-up-token-of-the-first-tenant", TWO = "made-up-token-of-the-second-tenant", THREE = "made-up-token-of-the-third-tenant!";
    private static final Map<String, Class<?>> ANSWERS = Map.of(
            "/fieldwatch-agent/flag/v1/_prioritize", Contract.Assessments.class, "/fieldwatch-agent/advice/v1/_create", Contract.DayAdvice.class,
            "/fieldwatch-agent/rule/v1/_suggest", Contract.RuleChoices.class);

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @MockitoBean ChatModel model;

    JsonNode operation(String path) throws IOException {
        try (InputStream in = Files.newInputStream(Path.of("openapi.yaml"))) {
            return json.valueToTree(((Map<?, ?>) ((Map<?, ?>) new Yaml().<Map<String, Object>>load(in).get("paths")).get(path)).get("post"));
        }
    }

    ObjectNode example(String path) throws IOException {
        return (ObjectNode) operation(path).at("/requestBody/content/application~1json/example");
    }

    ResultActions call(String path, String token, String body) throws Exception {
        return mvc.perform(post(path).header("Authorization", "Bearer " + token).contentType("application/json").content(body));
    }

    @ParameterizedTest
    @ValueSource(strings = {"/fieldwatch-agent/flag/v1/_prioritize", "/fieldwatch-agent/advice/v1/_create", "/fieldwatch-agent/rule/v1/_suggest"})
    void theContractsExamplesWork(String path) throws Exception {
        JsonNode answer = operation(path).at("/responses/200/content/application~1json/example");
        Object value = json.treeToValue(answer, ANSWERS.get(path));
        when(model.ask(any(), any(), any())).thenAnswer(c -> value);
        String got = call(path, ONE, example(path).toString()).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        assertThat(json.readTree(got)).isEqualTo(answer);
        ArgumentCaptor<String> data = ArgumentCaptor.forClass(String.class);
        verify(model).ask(any(), any(), data.capture());
        assertThat(data.getValue()).doesNotContain("one", ONE).contains("ref");
    }

    /** Nothing that is not in the contract can reach the model, not even deep inside. */
    @Test
    void anUnknownFieldOrARealCountIsRefused() throws Exception {
        ObjectNode name = example("/fieldwatch-agent/advice/v1/_create");
        ((ObjectNode) name.path("areas").path(0)).put("area_name", "A made-up village");
        ObjectNode ref = example("/fieldwatch-agent/flag/v1/_prioritize");
        ((ObjectNode) ref.path("flags").path(0)).put("ref", "W-12345");
        ObjectNode reason = example("/fieldwatch-agent/flag/v1/_prioritize");
        ((ObjectNode) reason.path("rules").path(0).path("dismissal_reasons")).put("a note with a name", 5);
        for (ObjectNode bad : List.of(name, ref, reason)) {
            String path = bad.has("areas") ? "/fieldwatch-agent/advice/v1/_create" : "/fieldwatch-agent/flag/v1/_prioritize";
            String body = call(path, ONE, bad.toString()).andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("BAD_REQUEST"))
                    .andReturn().getResponse().getContentAsString();
            assertThat(body).doesNotContain("village", "12345", "note");
        }
        verify(model, never()).ask(any(), any(), any());
    }

    @Test
    void onlyAKnownTokenGetsIn() throws Exception {
        String body = example("/fieldwatch-agent/advice/v1/_create").toString();
        for (String token : List.of("", "wrong", ONE + "x", "one")) call("/fieldwatch-agent/advice/v1/_create", token, body).andExpect(status().isUnauthorized());
        mvc.perform(post("/fieldwatch-agent/advice/v1/_create").contentType("application/json").content(body)).andExpect(status().isUnauthorized());
        mvc.perform(get("/health")).andExpect(status().isOk()).andExpect(jsonPath("$.status").value("ready"));
        verify(model, never()).ask(any(), any(), any());
    }

    @Test
    void eachTenantHasItsOwnNumberOfCalls() throws Exception {
        for (int i = 0; i < 41; i++) call("/fieldwatch-agent/advice/v1/_create", THREE, "{}"); // two minutes' worth, in case a minute ends now
        call("/fieldwatch-agent/advice/v1/_create", THREE, "{}").andExpect(status().isTooManyRequests()).andExpect(jsonPath("$.code").value("BUSY"));
        call("/fieldwatch-agent/advice/v1/_create", TWO, "{}").andExpect(status().isBadRequest());
    }

    @Test
    void aTooLargeRequestIsNotRead() throws Exception {
        call("/fieldwatch-agent/advice/v1/_create", TWO, "x".repeat(300_000)).andExpect(status().isPayloadTooLarge()).andExpect(jsonPath("$.code").value("TOO_LARGE"));
    }

    @Test
    void anErrorSaysWhetherTryingAgainHelps() throws Exception {
        String body = example("/fieldwatch-agent/advice/v1/_create").toString();
        Map<AgentException, Integer> cases = Map.of(AgentException.unavailable("a", null), 503, AgentException.badAnswer("b", null), 502, AgentException.refused("c", null), 422);
        for (Map.Entry<AgentException, Integer> c : cases.entrySet()) {
            org.mockito.Mockito.doThrow(c.getKey()).when(model).ask(any(), any(), any());
            call("/fieldwatch-agent/advice/v1/_create", TWO, body).andExpect(status().is(c.getValue())).andExpect(jsonPath("$.code").value(c.getKey().code()));
        }
        org.mockito.Mockito.reset(model);
        when(model.ask(any(), any(), any())).thenReturn(new Contract.DayAdvice(null));
        call("/fieldwatch-agent/advice/v1/_create", TWO, body).andExpect(status().isBadGateway());
    }

    /** Such an answer must not pass as "nothing special about these flags". */
    @Test
    void anAnswerThatLeavesOutMostFlagsIsNoAnswer() throws Exception {
        String body = example("/fieldwatch-agent/flag/v1/_prioritize").toString();
        when(model.ask(any(), any(), any())).thenReturn(new Contract.Assessments(List.of(new Contract.Assessment("F0", Contract.Priority.NORMAL, List.of()))));
        call("/fieldwatch-agent/flag/v1/_prioritize", TWO, body).andExpect(status().isBadGateway()).andExpect(jsonPath("$.code").value("BAD_ANSWER"));
    }

    @Test
    void weakOrSharedTokensStopTheStart() {
        for (String bad : Stream.of("", "one", "one:short", "one:" + ONE + ",two:" + ONE, "one:" + ONE + ",one:" + TWO).toList()) {
            assertThat(org.assertj.core.api.Assertions.catchThrowable(() -> new TokenFilter(new AgentProperties(bad, null, 1, null), json))).as(bad)
                    .isInstanceOf(IllegalStateException.class).hasMessageNotContaining(ONE);
        }
    }
}
