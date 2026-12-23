package org.egov.fieldwatch.agent.web;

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
import org.egov.fieldwatch.agent.config.AgentProperties;
import org.egov.fieldwatch.agent.model.AgentException;
import org.egov.fieldwatch.agent.model.ChatModel;
import org.egov.fieldwatch.agent.web.access.TokenFilter;
import org.egov.fieldwatch.agent.web.models.Contract;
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
@SpringBootTest(properties = {"agent.tokens=one:" + AgentApiTest.ONE + ", two:" + AgentApiTest.TWO + ",three:" + AgentApiTest.THREE, "agent.calls-per-minute=60", "agent.model.own.url=http://localhost:1"})
@AutoConfigureMockMvc
class AgentApiTest {
    static final String ONE = "made-up-token-of-the-first-tenant", TWO = "made-up-token-of-the-second-tenant", THREE = "made-up-token-of-the-third-tenant!";
    private static final Map<String, Class<?>> ANSWERS = Map.of(
            "/fieldwatch-agent/flag/v1/_prioritize", Contract.Assessments.class, "/fieldwatch-agent/advice/v1/_create", Contract.DayAdvice.class,
            "/fieldwatch-agent/rule/v1/_suggest", Contract.RuleChoices.class, "/fieldwatch-agent/insight/v1/_create", Contract.Insights.class,
            "/fieldwatch-agent/question/v1/_interpret", Contract.Lookup.class, "/fieldwatch-agent/case/v1/_explain", Contract.CaseHints.class);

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

    static <T> ChatModel.Answer<T> answer(T value) {
        return new ChatModel.Answer<>(value, "made-up-model", 10, 5);
    }

    ResultActions call(String path, String token, String body) throws Exception {
        return mvc.perform(post(path).header("Authorization", "Bearer " + token).contentType("application/json").content(body));
    }

    @ParameterizedTest
    @ValueSource(strings = {"/fieldwatch-agent/flag/v1/_prioritize", "/fieldwatch-agent/advice/v1/_create", "/fieldwatch-agent/rule/v1/_suggest",
            "/fieldwatch-agent/insight/v1/_create", "/fieldwatch-agent/question/v1/_interpret", "/fieldwatch-agent/case/v1/_explain"})
    void theContractsExamplesWork(String path) throws Exception {
        JsonNode answer = operation(path).at("/responses/200/content/application~1json/example");
        Object value = json.treeToValue(answer, ANSWERS.get(path));
        when(model.ask(any(), any(), any())).thenAnswer(c -> answer(value));
        String got = call(path, ONE, example(path).toString()).andExpect(status().isOk())
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.header().string("X-Agent-Model", "made-up-model"))
                .andReturn().getResponse().getContentAsString();
        assertThat(json.readTree(got)).isEqualTo(answer);
        ArgumentCaptor<String> data = ArgumentCaptor.forClass(String.class);
        verify(model).ask(any(), any(), data.capture());
        assertThat(data.getValue()).doesNotContain("one", ONE).contains(path.contains("question") ? "{WORKER}" : "\"ref\"");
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
            String body = call(path, ONE, bad.toString()).andExpect(status().isBadRequest()).andExpect(jsonPath("$.Errors[0].code").value("BAD_REQUEST"))
                    .andReturn().getResponse().getContentAsString();
            assertThat(body).doesNotContain("village", "12345", "note");
        }
        verify(model, never()).ask(any(), any(), any());
    }

    /** The engine masks a question. This is the second lock, for what it might miss. */
    @ParameterizedTest
    @ValueSource(strings = {"call 98765 43210", "flags of a.b@example.org", "see www.example.org", "flags near 12.34567, 76.54321", "<b>flags</b>", ""})
    void aQuestionWithPersonalDataNeverReachesTheModel(String text) throws Exception {
        for (boolean earlier : new boolean[] {false, true}) {
            if (earlier && text.isEmpty()) continue;
            ObjectNode request = example("/fieldwatch-agent/question/v1/_interpret");
            if (earlier) request.putArray("earlier").add(text);
            else request.put("question", text);
            String body = call("/fieldwatch-agent/question/v1/_interpret", ONE, request.toString()).andExpect(status().is4xxClientError())
                    .andReturn().getResponse().getContentAsString();
            if (!text.isEmpty()) assertThat(body).contains("SENSITIVE_DATA").doesNotContain(text);
        }
        verify(model, never()).ask(any(), any(), any());
    }

    @Test
    void aLookupWithAMissingFieldIsNotPassedOn() throws Exception {
        when(model.ask(any(), any(), any())).thenAnswer(c -> answer(new Contract.Lookup(Contract.Show.FLAGS, List.of(), null, Contract.HowSerious.ANY, false, false,
                0, 0, 0, Contract.Sort.USUAL, false)));
        String request = example("/fieldwatch-agent/question/v1/_interpret").toString();
        call("/fieldwatch-agent/question/v1/_interpret", ONE, request).andExpect(status().isBadGateway()).andExpect(jsonPath("$.Errors[0].code").value("BAD_ANSWER"));
    }

    /** What a case is about in the field stays in the engine, and a hint is only passed on when it is whole and safe to read. */
    @Test
    void aCaseIsMaskedAndItsHintIsChecked() throws Exception {
        String path = "/fieldwatch-agent/case/v1/_explain";
        for (String field : List.of("area_path", "worker_ref", "day", "id")) {
            ObjectNode bad = example(path);
            ((ObjectNode) bad.path("cases").path(0)).put(field, "made-up");
            call(path, ONE, bad.toString()).andExpect(status().isBadRequest());
        }
        ObjectNode small = example(path);
        ((ObjectNode) small.path("cases").path(1)).put("flags", "three");
        call(path, ONE, small.toString()).andExpect(status().isBadRequest());
        verify(model, never()).ask(any(), any(), any());

        Contract.CaseHint good = new Contract.CaseHint("C1", Contract.Cause.BULK_ENTRY, "Was it typed in later?");
        for (List<Contract.CaseHint> bad : List.of(List.<Contract.CaseHint>of(), List.of(new Contract.CaseHint("C9", Contract.Cause.UNCLEAR, "How was the day?")),
                List.of(good, new Contract.CaseHint("C2", null, "How was the day?")), List.of(good, new Contract.CaseHint("C2", Contract.Cause.UNCLEAR, " ")),
                List.of(good, new Contract.CaseHint("C2", Contract.Cause.UNCLEAR, "Call 98450 12345?")))) {
            org.mockito.Mockito.reset(model);
            when(model.ask(any(), any(), any())).thenAnswer(c -> answer(new Contract.CaseHints(bad)));
            call(path, ONE, example(path).toString()).andExpect(status().isBadGateway()).andExpect(jsonPath("$.Errors[0].code").value("BAD_ANSWER"));
        }
    }

    @Test
    void onlyAKnownTokenGetsIn() throws Exception {
        String body = example("/fieldwatch-agent/advice/v1/_create").toString();
        for (String token : List.of("", "wrong", ONE + "x", "one")) call("/fieldwatch-agent/advice/v1/_create", token, body).andExpect(status().isUnauthorized());
        mvc.perform(post("/fieldwatch-agent/advice/v1/_create").contentType("application/json").content(body)).andExpect(status().isUnauthorized());
        when(model.ready()).thenReturn(true);
        mvc.perform(get("/health")).andExpect(status().isOk()).andExpect(jsonPath("$.status").value("ready")).andExpect(jsonPath("$.provider").value("OWN"));
        verify(model, never()).ask(any(), any(), any());
        when(model.ready()).thenReturn(false);
        mvc.perform(get("/health")).andExpect(status().isServiceUnavailable()).andExpect(jsonPath("$.status").value("not_ready"));
    }

    @Test
    void eachTenantHasItsOwnNumberOfCalls() throws Exception {
        for (int i = 0; i < 121; i++) call("/fieldwatch-agent/advice/v1/_create", THREE, "{}"); // two minutes' worth, in case a minute ends now
        call("/fieldwatch-agent/advice/v1/_create", THREE, "{}").andExpect(status().isTooManyRequests()).andExpect(jsonPath("$.Errors[0].code").value("BUSY"));
        call("/fieldwatch-agent/advice/v1/_create", TWO, "{}").andExpect(status().isBadRequest());
    }

    @Test
    void aTooLargeRequestIsNotRead() throws Exception {
        call("/fieldwatch-agent/advice/v1/_create", TWO, "x".repeat(300_000)).andExpect(status().isPayloadTooLarge()).andExpect(jsonPath("$.Errors[0].code").value("TOO_LARGE"));
    }

    @Test
    void anErrorSaysWhetherTryingAgainHelps() throws Exception {
        String body = example("/fieldwatch-agent/advice/v1/_create").toString();
        Map<AgentException, Integer> cases = Map.of(AgentException.unavailable("a", null), 503, AgentException.badAnswer("b", null), 502, AgentException.refused("c", null), 422);
        for (Map.Entry<AgentException, Integer> c : cases.entrySet()) {
            org.mockito.Mockito.doThrow(c.getKey()).when(model).ask(any(), any(), any());
            call("/fieldwatch-agent/advice/v1/_create", TWO, body).andExpect(status().is(c.getValue())).andExpect(jsonPath("$.Errors[0].code").value(c.getKey().code()));
        }
        org.mockito.Mockito.reset(model);
        when(model.ask(any(), any(), any())).thenAnswer(c -> answer(new Contract.DayAdvice(null)));
        call("/fieldwatch-agent/advice/v1/_create", TWO, body).andExpect(status().isBadGateway());
    }

    /** Such an answer must not pass as "nothing special about these flags". */
    @Test
    void anAnswerThatLeavesOutMostFlagsIsNoAnswer() throws Exception {
        String body = example("/fieldwatch-agent/flag/v1/_prioritize").toString();
        Contract.Assessment unknown = new Contract.Assessment("F0", Contract.Priority.NORMAL, List.of(Contract.Because.HIGH_SEVERITY));
        when(model.ask(any(), any(), any())).thenAnswer(c -> answer(new Contract.Assessments(List.of(unknown))));
        call("/fieldwatch-agent/flag/v1/_prioritize", TWO, body).andExpect(status().isBadGateway()).andExpect(jsonPath("$.Errors[0].code").value("BAD_ANSWER"));
    }

    @Test
    void weakOrSharedTokensStopTheStart() {
        for (String bad : Stream.of("", "one", "one:short", "one:" + ONE + ",two:" + ONE, "one:" + ONE + ",one:" + TWO).toList()) {
            assertThat(org.assertj.core.api.Assertions.catchThrowable(() -> new TokenFilter(new AgentProperties(bad, null, 1, null), json))).as(bad)
                    .isInstanceOf(IllegalStateException.class).hasMessageNotContaining(ONE);
        }
    }

    /** The second lock after the engine's masking: a text that looks like personal data never reaches the model. */
    @ParameterizedTest
    @ValueSource(strings = {"Call 98450 12345", "ask ravi@example.org", "see https://example.org/x", "www.example.com", "worker 3f2a9c4e1b7d8a60",
                            "at 12.97160, 77.59460", "<script>x</script>", "[click](here)"})
    void personalDataOrALinkIsNeverSent(String text) throws Exception {
        ObjectNode body = example("/fieldwatch-agent/flag/v1/_prioritize");
        ((ObjectNode) body.path("rules").path(0)).put("title", text);
        String got = call("/fieldwatch-agent/flag/v1/_prioritize", ONE, body.toString()).andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.Errors[0].code").value("SENSITIVE_DATA")).andReturn().getResponse().getContentAsString();
        assertThat(got).contains("rules[0].title").doesNotContain(text);
        verify(model, never()).ask(any(), any(), any());
    }

    /** Supervisors read the answers, so a link, markup, a phone number or a too long text never gets through. */
    @Test
    void anUnsafeOrTooLongAnswerIsNotPassedOn() throws Exception {
        String body = example("/fieldwatch-agent/advice/v1/_create").toString();
        for (String bad : List.of("Read https://example.org first", "Call 98450 12345 now", "<b>Now</b>", "x".repeat(400))) {
            org.mockito.Mockito.reset(model);
            when(model.ask(any(), any(), any())).thenAnswer(c -> answer(new Contract.DayAdvice(List.of(new Contract.Advice("A1", List.of("S1"), "A title", bad, "A step")))));
            String got = call("/fieldwatch-agent/advice/v1/_create", ONE, body).andExpect(status().isBadGateway())
                    .andExpect(jsonPath("$.Errors[0].code").value("BAD_ANSWER")).andReturn().getResponse().getContentAsString();
            assertThat(got).as(bad).doesNotContain(bad);
        }
    }

    /** Masking rules of the engine are part of the contract: small areas and wrong counts are refused. */
    @Test
    void theContractsLimitsAreKept() throws Exception {
        ObjectNode small = example("/fieldwatch-agent/advice/v1/_create");
        ((ObjectNode) small.path("areas").path(0)).put("workers", 4);
        call("/fieldwatch-agent/advice/v1/_create", ONE, small.toString()).andExpect(status().isBadRequest());
        ObjectNode many = example("/fieldwatch-agent/flag/v1/_prioritize");
        ((ObjectNode) many.path("flags").path(0)).put("other_rules_today", 4);
        call("/fieldwatch-agent/flag/v1/_prioritize", ONE, many.toString()).andExpect(status().isBadRequest());
        ObjectNode note = example("/fieldwatch-agent/insight/v1/_create");
        ((ObjectNode) note.path("flags").path(0)).put("final_note", "A note with a name");
        call("/fieldwatch-agent/insight/v1/_create", ONE, note.toString()).andExpect(status().isBadRequest());
        verify(model, never()).ask(any(), any(), any());
    }

    @Test
    void anInsightAboutASupervisorNamesOnlyALabel() throws Exception {
        String body = example("/fieldwatch-agent/insight/v1/_create").toString();
        Contract.Insight named = new Contract.Insight(Contract.InsightType.SUPPORT_NEEDED, "t", "s", "c", "a", "k", Contract.Confidence.LOW, List.of("F1"), "Ravi");
        when(model.ask(any(), any(), any())).thenAnswer(c -> answer(new Contract.Insights(List.of(named))));
        call("/fieldwatch-agent/insight/v1/_create", ONE, body).andExpect(status().isBadGateway());
    }
}
