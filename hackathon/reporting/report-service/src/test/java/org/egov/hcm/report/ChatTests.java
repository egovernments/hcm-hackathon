package org.egov.hcm.report;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Clock;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.egov.hcm.report.core.chat.Grounding;
import org.egov.hcm.report.core.scope.ScopeResolver;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.port.LlmPort;
import org.egov.hcm.report.port.LlmPort.LlmException;
import org.egov.hcm.report.port.LlmPort.Reply;
import org.egov.hcm.report.port.LlmPort.Task;
import org.egov.hcm.report.port.UserDirectoryPort;
import org.egov.hcm.report.port.UserDirectoryPort.Jurisdiction;
import org.egov.hcm.report.port.WorkflowPort;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

@SpringBootTest
@AutoConfigureMockMvc
@ContextConfiguration(initializers = AnalyticsTestStore.class)
@Import(TestContainersConfig.class)
class ChatTests {

    static final String API = "/report-service/v1/";

    @Autowired
    MockMvc mvc;

    @Autowired
    JsonMapper json;

    @Autowired
    JdbcClient jdbc;

    @MockitoBean
    LlmPort llm;

    @MockitoBean
    Clock clock;

    @MockitoBean
    UserDirectoryPort directory;

    @MockitoBean
    WorkflowPort workflow;

    @MockitoSpyBean
    ScopeResolver resolver;

    final String national = UUID.randomUUID().toString();
    final String district = UUID.randomUUID().toString();
    final String viewer = UUID.randomUUID().toString();
    final ArrayDeque<Object> script = new ArrayDeque<>();
    final List<JsonNode> sent = new ArrayList<>();
    final List<String> systems = new ArrayList<>();

    @BeforeEach
    void users() {
        when(clock.instant()).thenReturn(Instant.parse("2026-01-20T06:00:00Z"));
        when(directory.jurisdictions(any(), any())).thenAnswer(call -> {
            Object user = call.getArgument(1);
            return district.equals(user) ? List.of(new Jurisdiction("N_D1", "LGA")) : List.of(new Jurisdiction("N_LAND", "Country"));
        });
        when(llm.ask(any(), any(), any(), any())).thenAnswer(call -> {
            systems.add(call.getArgument(1));
            sent.add(json.readTree(call.<String>getArgument(2)));
            Object next = script.pop();
            if (next instanceof LlmException e) {
                throw e;
            }
            return next;
        });
    }

    void model(String tool, Map<String, Object> input) {
        script.add(new Reply(tool, json.valueToTree(input), "", "test-model", 10, 5));
    }

    static Map<String, Object> coverage(Object... more) {
        Map<String, Object> input = new LinkedHashMap<>(Map.of("template_code", "COVERAGE_BY_BOUNDARY", "area_codes", List.of(), "filters", List.of()));
        for (int i = 0; i < more.length; i += 2) {
            input.put((String) more[i], more[i + 1]);
        }
        return input;
    }

    String role(String user) {
        return user.equals(district) ? "DISTRICT_SUPERVISOR" : user.equals(viewer) ? "UNKNOWN_ROLE" : "NATIONAL_SUPERVISOR";
    }

    ResultActions call(String path, String user, Map<String, Object> body) throws Exception {
        Map<String, Object> request = new HashMap<>(body);
        request.put("RequestInfo", Map.of("apiId", "test-ui", "userInfo", Map.of("uuid", user, "tenantId", "north", "roles",
                List.of(Map.of("code", role(user), "tenantId", "north")))));
        return mvc.perform(post(API + path).contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(request)));
    }

    JsonNode body(ResultActions result) throws Exception {
        return json.readTree(result.andReturn().getResponse().getContentAsString());
    }

    String open(String user) throws Exception {
        return body(call("chat/sessions/_create", user, Map.of("idempotencyKey", "open-" + UUID.randomUUID(), "tenantId", "north",
                "contextId", "n0")).andExpect(status().isOk())).at("/session/id").asString();
    }

    ResultActions send(String user, String session, Map<String, Object> content) throws Exception {
        Map<String, Object> request = new HashMap<>(content);
        request.putIfAbsent("idempotencyKey", "msg-" + UUID.randomUUID());
        request.put("tenantId", "north");
        request.put("sessionId", session);
        return call("chat/messages/_create", user, request);
    }

    JsonNode say(String user, String session, String text) throws Exception {
        return body(send(user, session, Map.of("text", text)).andExpect(status().isOk())).get("message");
    }

    @Test
    void openingAChatCallsNoModelAndOffersQuestions() throws Exception {
        Map<String, Object> request = Map.of("idempotencyKey", "open-once-" + national, "tenantId", "north", "contextId", "n0");
        JsonNode first = body(call("chat/sessions/_create", national, request).andExpect(status().isOk()));
        assertThat(first.at("/suggestedQuestions/0/text").asString()).isNotBlank();
        assertThat(body(call("chat/sessions/_create", national, request).andExpect(status().isOk())).at("/session/id"))
                .isEqualTo(first.at("/session/id"));
        verify(llm, times(0)).ask(any(), any(), any(), any());
        call("chat/sessions/_create", viewer, Map.of("idempotencyKey", "open-viewer-1", "tenantId", "north", "contextId", "n0"))
                .andExpect(status().isForbidden());
    }

    List<String> starters(String user, String locale) throws Exception {
        return body(call("chat/sessions/_create", user, Map.of("idempotencyKey", "open-" + UUID.randomUUID(), "tenantId", "north",
                "contextId", "n0", "locale", locale)).andExpect(status().isOk())).get("suggestedQuestions").findValuesAsString("text");
    }

    @Test
    void theStarterQuestionsAreInTheLanguageOfTheSession() throws Exception {
        jdbc.sql("DELETE FROM insight").update();
        for (Map.Entry<String, String> question : Map.of("fr_FR", "Quelle zone a la couverture la plus basse ?", "pt_MZ",
                "Que área tem a cobertura mais baixa?", "en_IN", "Which area has the lowest coverage?").entrySet()) {
            jdbc.sql("DELETE FROM chat_session WHERE owner_uuid = :user").param("user", UUID.fromString(national)).update();
            assertThat(starters(national, question.getKey())).startsWith(question.getValue());
        }
    }

    @Test
    void everyNewChatOffersOtherQuestionsUntilAllWereShown() throws Exception {
        jdbc.sql("DELETE FROM insight").update();
        List<String> shown = new ArrayList<>();
        for (int chat = 0; chat < 3; chat++) {
            shown.addAll(starters(national, "en_IN"));
        }
        assertThat(shown).hasSize(9).doesNotHaveDuplicates();
        assertThat(shown).startsWith("Which area has the lowest coverage?").contains("Where is coverage lowest?");
    }

    @Test
    void aChatDoesNotOfferTheSameQuestionTwice() throws Exception {
        String session = open(national);
        List<String> shown = new ArrayList<>();
        for (int turn = 0; turn < 3; turn++) {
            model("refuse", Map.of("reason", "OFF_TOPIC", "text", "I can only help with reports."));
            shown.addAll(say(national, session, "Something else " + "please ".repeat(turn)).at("/actions/0/options").findValuesAsString("text"));
        }
        assertThat(shown).isNotEmpty().doesNotHaveDuplicates();
    }

    @Test
    void aPreviewInTheChatAsksWhatFitsTheReportAndNotAgain() throws Exception {
        String session = open(national);
        model("propose_report", coverage("sheets", List.of(), "format", null));
        JsonNode first = say(national, session, "Show coverage");
        List<String> keys = first.at("/preview/questions").findValuesAsString("key");
        assertThat(keys).isNotEmpty().hasSizeLessThanOrEqualTo(3);
        assertThat(first.at("/actions/0/action").asString()).isEqualTo("GENERATE_REPORT");
        model("propose_report", coverage("sheets", List.of(), "format", null));
        assertThat(say(national, session, "Show coverage again").at("/preview/questions").findValuesAsString("key")).doesNotContainAnyElementsOf(keys);
    }

    @Test
    void theGreetingFallsBackToTheAreasBelow() throws Exception {
        jdbc.sql("DELETE FROM insight").update();
        jdbc.sql("""
                INSERT INTO insight (id, tenant_id, context_id, boundary_code, rule, template_code, priority, score, text, figures, stale, computed_at)
                VALUES (gen_random_uuid(), 'north', 'n0', 'N_P1', 'BOUNDARIES_BEHIND_TARGET', 'COVERAGE_BY_BOUNDARY', 1, 1, 'Made-up card.', '{}',
                    false, '2026-01-20T05:00:00Z')""").update();
        JsonNode opened = body(call("chat/sessions/_create", national, Map.of("idempotencyKey", "open-" + UUID.randomUUID(), "tenantId", "north",
                "contextId", "n0")).andExpect(status().isOk()));
        assertThat(opened.at("/insights/0/boundaryCode").asString()).isEqualTo("N_P1");
        assertThat(opened.get("suggestedQuestions").findValuesAsString("text")).doesNotContain("Which area has the lowest coverage?");

        jdbc.sql("""
                INSERT INTO insight (id, tenant_id, context_id, boundary_code, rule, template_code, priority, score, text, figures, stale, computed_at)
                VALUES (gen_random_uuid(), 'north', 'n0', 'N_P1', 'STOCK_RISK', 'STOCK_RECONCILIATION', 0, 1, 'Made-up card.', '{}',
                    false, '2026-01-20T05:00:00Z')""").update();
        opened = body(call("chat/sessions/_create", national, Map.of("idempotencyKey", "open-" + UUID.randomUUID(), "tenantId", "north",
                "contextId", "n0")).andExpect(status().isOk()));
        jdbc.sql("DELETE FROM insight").update();
        assertThat(opened.get("suggestedQuestions").findValuesAsString("text")).hasSizeLessThanOrEqualTo(3)
                .startsWith("Where is coverage lowest?")
                .doesNotContain("Show the stock balance of each facility.", "How much stock is left at each facility?");
    }

    @Test
    void theOverallCoverageAnswersAQuestionAboutProgress() throws Exception {
        String session = open(national);
        model("answer_question", coverage("column", "coverage_pct", "ask", "OVERALL"));
        assertThat(say(national, session, "How is the campaign going?").get("text").asString()).matches("Coverage % overall in cycle \\d+: \\d+\\.\\d%\\.");
        assertThat(systems.getLast()).contains("coverage_change").contains("about progress");
    }

    @Test
    void aProposalBecomesAPreviewWhoseButtonsRunTheHeldSpec() throws Exception {
        String session = open(national);
        model("propose_report", coverage("sheets", List.of(), "format", "CSV"));
        JsonNode message = say(national, session, "coverage report");
        assertThat(message.get("type").asString()).isEqualTo("preview");
        assertThat(message.at("/preview/spec/templateCode").asString()).isEqualTo("COVERAGE_BY_BOUNDARY");
        assertThat(message.at("/preview/synthetic").asBoolean()).isTrue();
        assertThat(message.get("actions").findValuesAsString("action")).containsExactly("GENERATE_REPORT", "SCHEDULE");
        assertThat(message.at("/actions/0/formats").isEmpty()).isTrue();
        Map<String, Object> held = Map.of("spec", Map.of("tenantId", "north", "contextId", "n0", "format", "CSV",
                "specRef", message.at("/actions/0/ref").asString()));
        call("reports/_preview", national, held).andExpect(status().isOk());
        call("reports/_preview", district, held).andExpect(status().isBadRequest());

        model("propose_report", coverage("sheets", List.of(Map.of("key", "coverage", "columns", List.of("boundary", "cycle", "reached"),
                "sort", List.of())), "format", "XLSX"));
        JsonNode refined = say(national, session, "only the reached column");
        assertThat(sent.getLast().at("/currentSpec/templateCode").asString()).isEqualTo("COVERAGE_BY_BOUNDARY");
        assertThat(sent.getLast().at("/history/0/user").asString()).isEqualTo("coverage report");
        assertThat(refined.at("/preview/columns").findValuesAsString("code")).contains("reached").doesNotContain("target");
        assertThat(jdbc.sql("SELECT count(*) FROM audit_event WHERE object_id = :id AND action = 'CHAT_TURN' AND outcome = 'SUCCESS'")
                .param("id", session).query(Long.class).single()).isEqualTo(2);
    }

    @Test
    void theFileTypeIsNotChosenUntilTheUserPicksOne() throws Exception {
        String session = open(district);
        model("propose_report", coverage("sheets", List.of(), "format", null));
        JsonNode message = say(district, session, "coverage report");
        assertThat(message.at("/actions/0/formats").valueStream().map(JsonNode::asString)).containsExactly("XLSX", "CSV", "PDF");
        assertThat(message.at("/preview/spec").has("format")).isFalse();
        assertThat(message.get("actions").size()).isEqualTo(2);
        Map<String, Object> picked = Map.of("tenantId", "north", "contextId", "n0", "format", "CSV", "specRef", message.at("/actions/0/ref").asString());
        assertThat(body(call("reports/_create", district, Map.of("idempotencyKey", "run-" + UUID.randomUUID(), "spec", picked))
                .andExpect(status().isOk())).at("/run/format").asString()).isEqualTo("CSV");
        model("answer_question", coverage("column", "reached", "ask", "OVERALL"));
        JsonNode answer = say(district, session, "how many reached overall");
        assertThat(sent.getLast().get("currentSpec").has("format")).isFalse();
        assertThat(answer.at("/actions/0/formats").size()).isEqualTo(3);
    }

    @Test
    void aSheetCanBeSplitByAreaFromTheChat() throws Exception {
        String session = open(national);
        Map<String, Object> sheet = new HashMap<>(Map.of("key", "coverage", "columns", List.of(), "sort", List.of(), "split_by", "boundary"));
        model("propose_report", coverage("sheets", List.of(sheet), "format", "XLSX"));
        JsonNode message = say(national, session, "coverage with one sheet per area");
        assertThat(message.at("/preview/spec/sheets/0/splitBy").asString()).isEqualTo("boundary");
    }

    @Test
    void rowsCanBeKeptBelowANumberFromTheChat() throws Exception {
        String session = open(national);
        Map<String, Object> sheet = new HashMap<>(Map.of("key", "coverage", "columns", List.of(), "sort", List.of(),
                "row_filter", Map.of("column", "coverage_pct", "op", "LT", "value", 0)));
        model("propose_report", coverage("sheets", List.of(sheet), "format", "XLSX"));
        JsonNode message = say(national, session, "only coverage below zero");
        assertThat(message.at("/preview/spec/sheets/0/rowFilter/column").asString()).isEqualTo("coverage_pct");
        assertThat(message.at("/preview/estimate/rows").asInt()).isZero();
        assertThat(message.at("/actions/0/options/0/text").asString()).isEqualTo("Keep all rows, whatever the value");
        assertThat(message.get("actions").size()).isEqualTo(1);
        assertThat(message.at("/preview/query").asString()).contains("WHERE _c").doesNotContain("north");
    }

    @Test
    void aReportWithoutRowsOffersAWiderOne() throws Exception {
        String session = open(national);
        model("propose_report", coverage("template_code", "BENEFICIARY_LIST", "filters", List.of(filter("cycle", List.of("99"))),
                "sheets", List.of(), "format", null));
        JsonNode message = say(national, session, "children in cycle 99");
        assertThat(message.get("text").asString()).startsWith("Nothing matches this report.");
        assertThat(message.at("/actions/0/options").findValuesAsString("text")).containsExactly("Use all cycles");
        assertThat(message.at("/actions/0/kind").asString()).isEqualTo("choice");

        model("propose_report", coverage("filters", List.of(filter("boundary_level", List.of("VILLAGE"))), "sheets", List.of(), "format", null));
        JsonNode other = say(national, session, "coverage by village");
        assertThat(other.at("/actions/0/options/0/text").asString()).isEqualTo("Show it by this area type: Country");
    }

    @Test
    void aSavedReportIsFoundByAsking() throws Exception {
        String session = open(national);
        JsonNode saved = body(call("templates/_create", national, Map.of("idempotencyKey", "tmpl-" + UUID.randomUUID(), "template",
                Map.of("name", "Ward coverage", "visibility", "TEAM", "spec", Map.of("tenantId", "north", "contextId", "n0",
                        "templateCode", "COVERAGE_BY_BOUNDARY")))).andExpect(status().isOk()));
        model("open_saved", Map.of("code", saved.at("/template/code").asString()));
        JsonNode message = say(national, session, "Is there a ward coverage report?");
        assertThat(message.get("type").asString()).isEqualTo("preview");
        assertThat(message.get("text").asString()).startsWith("Yes, \"Ward coverage\" is saved.");
        assertThat(sent.getLast().at("/savedReports/0/name").asString()).isEqualTo("Ward coverage");
    }

    @Test
    void withNothingSavedTheChatSaysSoAndOffersToMakeOne() throws Exception {
        String session = open(district);
        model("open_saved", Map.of("code", "NONE"));
        JsonNode message = say(district, session, "Is there a district coverage report saved?");
        assertThat(sent.getLast().get("savedReports").isEmpty() && sent.getLast().get("pastReports").isEmpty()).isTrue();
        assertThat(message.get("text").asString()).startsWith("No report is saved yet.");
        model("propose_report", coverage("sheets", List.of(), "format", "CSV"));
        send(district, session, Map.of("reply", Map.of("actionId", message.at("/actions/0/id").asString(), "optionCodes", List.of("1"))))
                .andExpect(status().isOk());
        assertThat(sent.getLast().get("message").asString()).isEqualTo("Yes, make this report");
        assertThat(sent.getLast().at("/history/0/user").asString()).isEqualTo("Is there a district coverage report saved?");
    }

    String finishedRun(String user, boolean hidden) throws Exception {
        String id = body(call("reports/_create", user, Map.of("idempotencyKey", "run-" + UUID.randomUUID(), "private", hidden,
                "spec", Map.of("tenantId", "north", "contextId", "n0", "templateCode", "COVERAGE_BY_BOUNDARY", "format", "CSV",
                        "filters", Map.of("boundary_level", Map.of("values", List.of("DISTRICT")))))).andExpect(status().isOk()))
                .at("/run/id").asString();
        jdbc.sql("UPDATE report_run SET status = 'COMPLETED' WHERE id = CAST(:id AS uuid)").param("id", id).update();
        return id;
    }

    @Test
    void anEarlierReportIsFoundByAskingButNeverAPrivateOneOfSomebodyElse() throws Exception {
        String colleague = UUID.randomUUID().toString();
        finishedRun(colleague, true);
        String own = finishedRun(national, true);
        String session = open(national);
        model("open_saved", Map.of("code", "past-a"));
        JsonNode message = say(national, session, "Open the district coverage report I made");
        JsonNode past = sent.getLast().get("pastReports");
        assertThat(past.size()).isEqualTo(1);
        assertThat(past.at("/0/report").asString()).isEqualTo("COVERAGE_BY_BOUNDARY");
        assertThat(past.at("/0/areaTypes/0").asString()).isEqualTo("DISTRICT");
        assertThat(sent.getLast().toString()).doesNotContain(own);
        assertThat(message.get("text").asString()).startsWith("Yes. The report \"Coverage by area\" for all your areas was created on ");
        assertThat(message.at("/actions/0/action").asString()).isEqualTo("OPEN_REPORT");
        assertThat(message.at("/actions/0/ref").asString()).isEqualTo(own);
    }

    @Test
    void anAreaOutsideTheScopeIsRefusedByTheServer() throws Exception {
        String session = open(district);
        model("propose_report", coverage("area_codes", List.of("N_D2"), "sheets", List.of(), "format", "CSV"));
        JsonNode message = say(district, session, "coverage for N_D2");
        assertThat(message.get("type").asString()).isEqualTo("refusal");
        assertThat(message.get("refusalReason").asString()).isEqualTo("OUT_OF_SCOPE");
        assertThat(message.get("text").asString()).doesNotContain("N_D2").contains("River District");
        assertThat(message.at("/actions/0/options").findValuesAsString("text")).containsExactly("River District");
        assertThat(jdbc.sql("SELECT count(*) FROM audit_event WHERE object_id = :id AND action = 'CHAT_TURN' AND outcome = 'REFUSED'")
                .param("id", session).query(Long.class).single()).isEqualTo(1);
    }

    @Test
    void anAreaLookupReturnsOnlyAreasOfTheCaller() throws Exception {
        String session = open(district);
        model("find_areas", Map.of("area_type", "DISTRICT", "name", ""));
        model("find_areas", Map.of("area_type", "ADMINISTRATIVE_POST", "name", "n_a"));
        model("refuse", Map.of("reason", "OUT_OF_SCOPE", "text", ""));
        say(district, session, "coverage for Hill District");
        assertThat(sent.getLast().at("/areasFound/0/matches").findValuesAsString("code")).containsExactly("N_D1");
        assertThat(sent.getLast().at("/areasFound/1/matches").findValuesAsString("code")).containsExactly("N_A11", "N_A12");
        assertThat(sent.toString()).doesNotContain("N_D2").doesNotContain("N_A21");
        assertThat(jdbc.sql("""
                SELECT round || ':' || status || ':' || task || ':' || input_tokens || ':' || output_tokens || ':' || (user_chars > 0)
                    || ':' || (system_chars > 0) || ':' || (tools_chars > 0) || ':' || (scope_key LIKE 'north|n0|%')
                FROM llm_call WHERE session_id = CAST(:id AS uuid) ORDER BY round""").param("id", session).query(String.class).list())
                .containsExactly("0:OK:CHAT:10:5:true:true:true:true", "1:OK:CHAT:10:5:true:true:true:true", "2:OK:CHAT:10:5:true:true:true:true");
    }

    @Test
    void theServerWorksOutTheAnswerAndTheModelNeverSeesAFigure() throws Exception {
        String session = open(national);
        model("answer_question", coverage("filters", List.of(filter("boundary_level", List.of("DISTRICT"))), "column", "coverage_pct", "ask", "LOWEST"));
        JsonNode lowest = say(national, session, "Which district has the lowest coverage?");
        assertThat(lowest.get("type").asString()).isEqualTo("answer");
        assertThat(lowest.get("text").asString()).matches("Coverage % in cycle \\d+ is lowest in .+: \\d+\\.\\d%\\..*");
        assertThat(lowest.at("/actions/0/action").asString()).isEqualTo("GENERATE_REPORT");
        assertThat(sent.getFirst().toString()).doesNotContain("Coverage % in cycle");
        model("answer_question", coverage("column", "reached", "ask", "OVERALL"));
        assertThat(say(national, session, "how many reached overall").get("text").asString()).matches("Reached overall in cycle \\d+: \\d+\\.");
    }

    @Test
    void lowestAndHighestCompareTheAreasBelowTheOnlyOneAtTheTop() throws Exception {
        String session = open(national);
        for (List<Object> filters : List.of(List.<Object>of(), List.<Object>of(filter("boundary_level", List.of("COUNTRY"))))) {
            for (String ask : List.of("LOWEST", "HIGHEST")) {
                model("answer_question", coverage("filters", filters, "column", "coverage_pct", "ask", ask));
                JsonNode answer = say(national, session, "Which area has the " + ask + " coverage?");
                assertThat(answer.get("text").asString()).containsPattern("(River District|N_D2): \\d");
                Map<String, Object> held = Map.of("tenantId", "north", "contextId", "n0", "format", "CSV",
                        "specRef", answer.at("/actions/0/ref").asString());
                assertThat(body(call("reports/_preview", national, Map.of("spec", held)).andExpect(status().isOk()))
                        .at("/preview/spec/filters/boundary_level/values/0").asString()).isEqualTo("DISTRICT");
            }
        }
    }

    JsonNode pick(String user, String session, JsonNode message) throws Exception {
        return body(send(user, session, Map.of("reply", Map.of("actionId", message.at("/actions/1/id").asString(),
                "optionCodes", List.of(message.at("/actions/1/options/0/code").asString())))).andExpect(status().isOk())).get("message");
    }

    @Test
    void anAnswerOffersOneNextStepThatNeedsNoModel() throws Exception {
        String session = open(national);
        model("answer_question", coverage("column", "coverage_pct", "ask", "HIGHEST"));
        JsonNode highest = say(national, session, "Which area has the highest coverage?");
        assertThat(highest.at("/actions/1/options").size()).isEqualTo(1);
        assertThat(highest.at("/actions/1/options/0/text").asString()).isEqualTo("Coverage %: which area inside River District is highest?");
        JsonNode inside = pick(national, session, highest);
        assertThat(inside.get("type").asString()).isEqualTo("answer");
        assertThat(inside.get("text").asString()).containsPattern("is highest in (?!River District).+: \\d");
        assertThat(inside.at("/actions/0/action").asString()).isEqualTo("GENERATE_REPORT");
        assertThat(inside.at("/actions/1/options/0/text").asString()).isEqualTo("Compare with cycle 1");
        JsonNode before = pick(national, session, inside);
        assertThat(before.get("text").asString()).contains("in cycle 1 ");
        assertThat(before.get("actions").size()).isEqualTo(1);

        model("answer_question", coverage("column", "coverage_pct", "ask", "OVERALL"));
        JsonNode overall = say(national, session, "How is the campaign going?");
        assertThat(pick(national, session, overall).get("text").asString()).startsWith("Coverage % overall in cycle 1: ");
        assertThat(sent).hasSize(2);
    }

    @Test
    void theQuestionsOfTheScreensInsightsHaveAWorkingReply() throws Exception {
        String session = open(national);
        model("answer_question", coverage("area_codes", List.of("N_P1"), "column", "coverage_pct", "ask", "LOWEST"));
        assertThat(say(national, session, "Which areas in First Province have the lowest coverage?").get("type").asString()).isEqualTo("answer");
        model("propose_report", coverage("area_codes", List.of("N_P1"), "sheets", List.of(Map.of("key", "coverage", "columns",
                List.of("boundary", "cycle", "target", "reached", "gap"), "sort", List.of(Map.of("key", "gap", "dir", "desc")))), "format", null));
        JsonNode gap = say(national, session, "How far is each area in First Province from its target?");
        assertThat(gap.get("type").asString()).isEqualTo("preview");
        assertThat(gap.at("/preview/estimate/rows").asInt()).isPositive();
        model("propose_report", coverage("template_code", "STOCK_RECONCILIATION", "area_codes", List.of("N_P1"), "sheets", List.of(), "format", null));
        JsonNode stock = say(national, session, "Show the stock balance of each facility in First Province.");
        assertThat(stock.get("type").asString()).isEqualTo("preview");
        assertThat(stock.at("/preview/columns").findValuesAsString("code")).contains("holder_name", "in_hand");
    }

    @Test
    void aFailedLookupDropsTheNextStepAndNotTheAnswer() throws Exception {
        String session = open(national);
        doThrow(new ReportException(ErrorCode.SCOPE_SOURCE_UNAVAILABLE, "Down.", "Down.", Map.of())).when(resolver).narrow(any(), eq(List.of("N_D1")));
        model("answer_question", coverage("column", "coverage_pct", "ask", "HIGHEST"));
        JsonNode answer = say(national, session, "Which area has the highest coverage?");
        assertThat(answer.get("text").asString()).contains("River District");
        assertThat(answer.at("/actions/1/options/0/text").asString()).isEqualTo("Compare with cycle 1");
    }

    static Map<String, Object> filter(String key, List<String> values) {
        Map<String, Object> filter = new HashMap<>(Map.of("key", key, "values", values));
        filter.put("from", null);
        filter.put("to", null);
        return filter;
    }

    @Test
    void aRejectedCallIsCorrectedAndGivingUpAsksTheUser() throws Exception {
        String session = open(national);
        model("answer_question", coverage("column", "no_such_column", "ask", "LOWEST"));
        script.add(new Reply(null, null, "Hello", "test-model", 1, 1));
        model("propose_report", coverage("filters", List.of(filter("cycle", List.of("1"))), "sheets", List.of(), "format", "CSV"));
        assertThat(say(national, session, "coverage in cycle 1").get("type").asString()).isEqualTo("preview");
        assertThat(sent.getLast().get("problems").size()).isEqualTo(2);
        for (int i = 0; i < 5; i++) {
            model("answer_question", coverage("column", "no_such_column", "ask", "LOWEST"));
        }
        assertThat(say(national, session, "hm").get("type").asString()).isEqualTo("question");
    }

    @Test
    void aQuestionIsAnsweredWithItsOptionsOnly() throws Exception {
        String session = open(national);
        model("ask_user", Map.of("question", "Which report do you need?", "options", List.of("Coverage", "Stock"), "ask_for_dates", true));
        JsonNode question = say(national, session, "report");
        String choice = question.at("/actions/0/id").asString();
        String form = question.at("/actions/1/id").asString();
        send(national, session, Map.of("reply", Map.of("actionId", choice, "optionCodes", List.of("9")))).andExpect(status().isBadRequest());
        send(national, session, Map.of("reply", Map.of("actionId", "act-other", "optionCodes", List.of("1")))).andExpect(status().isBadRequest());
        send(national, session, Map.of("reply", Map.of("actionId", form, "values", Map.of("role", "ADMIN")))).andExpect(status().isBadRequest());
        send(national, session, Map.of("text", "a", "reply", Map.of("actionId", choice))).andExpect(status().isBadRequest());
        send(national, session, Map.of()).andExpect(status().isBadRequest());
        assertThat(sent).hasSize(1);
        model("refuse", Map.of("reason", "UNSUPPORTED", "text", "There are 77 other reports."));
        JsonNode refused = body(send(national, session, Map.of("reply", Map.of("actionId", choice, "optionCodes", List.of("2"))))
                .andExpect(status().isOk())).get("message");
        assertThat(sent.getLast().get("message").asString()).isEqualTo("Stock");
        assertThat(refused.get("text").asString()).isEqualTo("The reports I have cannot show that.");
        assertThat(refused.at("/actions/0/options").findValuesAsString("text")).isNotEmpty()
                .doesNotContain("Which area has the lowest coverage?");
        model("refuse", Map.of("reason", "OFF_TOPIC", "text", "I only help with reports."));
        body(send(national, session, Map.of("reply", Map.of("actionId", form, "values",
                Map.of("date_range", Map.of("from", "2026-01-01", "to", "2026-01-10"))))).andExpect(status().isOk()));
        assertThat(sent.getLast().get("message").asString()).isEqualTo("Dates from 2026-01-01 to 2026-01-10");
    }

    @Test
    void aRepeatedMessageIsNotSentToTheModelAgain() throws Exception {
        String session = open(national);
        model("refuse", Map.of("reason", "OFF_TOPIC", "text", "I only help with reports."));
        Map<String, Object> message = Map.of("text", "tell me a joke", "idempotencyKey", "same-message-1");
        JsonNode first = body(send(national, session, message).andExpect(status().isOk()));
        assertThat(body(send(national, session, message).andExpect(status().isOk())).get("message")).isEqualTo(first.get("message"));
        assertThat(sent).hasSize(1);
        send(national, session, Map.of("text", "another", "idempotencyKey", "same-message-1")).andExpect(status().isConflict());
    }

    @Test
    void anUnusedSessionClosesAndItsSpecCarriesOver() throws Exception {
        String session = open(national);
        model("propose_report", coverage("sheets", List.of(), "format", "CSV"));
        Map<String, Object> asked = Map.of("text", "coverage report", "idempotencyKey", "same-message-2");
        when(clock.instant()).thenReturn(Instant.parse("2026-01-20T06:04:00Z"));
        JsonNode first = body(send(national, session, asked).andExpect(status().isOk())).get("message");
        when(clock.instant()).thenReturn(Instant.parse("2026-01-20T06:08:59Z"));
        JsonNode active = body(call("chat/sessions/_get", national, Map.of("tenantId", "north", "id", session)).andExpect(status().isOk()));
        assertThat(active.at("/session/status").asString()).isEqualTo("ACTIVE");
        assertThat(Instant.parse(active.at("/session/expiresAt").asString())).isEqualTo("2026-01-20T06:09:00Z");

        when(clock.instant()).thenReturn(Instant.parse("2026-01-20T06:09:00Z"));
        JsonNode refused = body(send(national, session, Map.of("text", "and now")).andExpect(status().isConflict()));
        assertThat(refused.at("/Errors/0/code").asString()).isEqualTo("SESSION_CLOSED");
        assertThat(sent).hasSize(1);
        assertThat(body(send(national, session, asked).andExpect(status().isOk())).get("message")).isEqualTo(first);
        JsonNode closed = body(call("chat/sessions/_get", national, Map.of("tenantId", "north", "id", session)).andExpect(status().isOk()));
        assertThat(closed.at("/session/status").asString()).isEqualTo("CLOSED");
        assertThat(closed.get("messages").size()).isEqualTo(2);

        model("refuse", Map.of("reason", "OFF_TOPIC", "text", "I only help with reports."));
        send(national, open(national), Map.of("text", "and now", "spec", json.convertValue(first.at("/preview/spec"), Map.class)))
                .andExpect(status().isOk());
        assertThat(sent.getLast().at("/currentSpec/templateCode").asString()).isEqualTo("COVERAGE_BY_BOUNDARY");
    }

    @Test
    void aSessionBelongsToItsOwner() throws Exception {
        String session = open(national);
        model("refuse", Map.of("reason", "OFF_TOPIC", "text", "I only help with reports."));
        say(national, session, "hello");
        JsonNode messages = body(call("chat/sessions/_get", national, Map.of("tenantId", "north", "id", session)).andExpect(status().isOk())).get("messages");
        assertThat(messages.findValuesAsString("role")).containsExactly("user", "assistant");
        call("chat/sessions/_get", district, Map.of("tenantId", "north", "id", session)).andExpect(status().isNotFound());
        send(district, session, Map.of("text", "hello")).andExpect(status().isNotFound());
    }

    @Test
    void aChatClosesWhenTheAreaOfItsOwnerChanges() throws Exception {
        Map<String, Object> opening = Map.of("idempotencyKey", "open-" + UUID.randomUUID(), "tenantId", "north", "contextId", "n0");
        String session = body(call("chat/sessions/_create", district, opening).andExpect(status().isOk())).at("/session/id").asString();
        model("refuse", Map.of("reason", "OFF_TOPIC", "text", "I only help with reports."));
        Map<String, Object> message = Map.of("text", "hello", "idempotencyKey", "before-the-move");
        send(district, session, message).andExpect(status().isOk());
        jdbc.sql("UPDATE chat_session SET scope_key = replace(scope_key, 'N_D1', 'N_D2') WHERE id = CAST(:id AS uuid)").param("id", session).update();
        call("chat/sessions/_get", district, Map.of("tenantId", "north", "id", session)).andExpect(status().isNotFound());
        send(district, session, message).andExpect(status().isNotFound());
        send(district, session, Map.of("text", "and now")).andExpect(status().isNotFound());
        jdbc.sql("UPDATE chat_session SET request_hash = 'made-under-another-scope' WHERE id = CAST(:id AS uuid)").param("id", session).update();
        call("chat/sessions/_create", district, opening).andExpect(status().isConflict());
        assertThat(sent).hasSize(1);
        open(district);
    }

    @Test
    void aModelThatIsDownAnswers503AndIsAudited() throws Exception {
        String session = open(national);
        script.add(new LlmException("HTTP_529"));
        assertThat(body(send(national, session, Map.of("text", "coverage")).andExpect(status().isServiceUnavailable()))
                .at("/Errors/0/code").asString()).isEqualTo("ASSISTANT_UNAVAILABLE");
        assertThat(jdbc.sql("SELECT outcome FROM audit_event WHERE object_id = :id AND action = 'CHAT_TURN'").param("id", session)
                .query(String.class).single()).isEqualTo("FAILED");
        assertThat(jdbc.sql("SELECT status || ':' || error_code FROM llm_call WHERE session_id = CAST(:id AS uuid)").param("id", session)
                .query(String.class).single()).isEqualTo("FAILED:HTTP_529");
    }

    @Test
    void aChatAnswerCarriesTheOwnBudgetAndAUsedUpBudgetAnswers429() throws Exception {
        String session = open(national);
        model("refuse", Map.of("reason", "OFF_TOPIC", "text", "I only help with reports."));
        JsonNode first = body(send(national, session, Map.of("text", "hello")).andExpect(status().isOk()));
        assertThat(first.at("/budget/usedTokensToday").asLong()).isEqualTo(15);
        assertThat(first.at("/budget/dailyTokens").asLong()).isEqualTo(2_000_000);
        jdbc.sql("""
                INSERT INTO llm_call (id, created_at, tenant_id, user_uuid, task, round, fallback, input_tokens, output_tokens,
                    cache_read_tokens, cache_write_tokens, cost_micro_usd, latency_ms, status, system_chars, tools_chars, user_chars)
                VALUES (gen_random_uuid(), '2026-01-20T01:00:00Z', 'north', CAST(:user AS uuid), 'CHAT', 0, false, 2000000, 0,
                    0, 0, 0, 0, 'OK', 0, 0, 0)""").param("user", national).update();
        JsonNode refused = body(send(national, session, Map.of("text", "coverage")).andExpect(status().isTooManyRequests()));
        assertThat(refused.at("/Errors/0/code").asString()).isEqualTo("AI_QUOTA_EXCEEDED");
        assertThat(refused.at("/Errors/0/params/limit").asString()).isEqualTo("USER_DAILY_TOKENS");
        assertThat(refused.at("/Errors/0/params/retryAfterSeconds").asString()).isEqualTo("64800");
        assertThat(sent).hasSize(1);
        assertThat(jdbc.sql("SELECT reason_code FROM audit_event WHERE object_id = :id AND action = 'CHAT_TURN' AND outcome = 'FAILED'")
                .param("id", session).query(String.class).single()).isEqualTo("AI_QUOTA_EXCEEDED");
        assertThat(jdbc.sql("SELECT status FROM llm_call WHERE session_id = CAST(:id AS uuid) ORDER BY created_at, status").param("id", session)
                .query(String.class).list()).containsExactlyInAnyOrder("OK", "REFUSED_QUOTA");
    }

    @Test
    void oneUserHasOneTurnInFlightSoParallelSessionsCannotOvershootTheBudget() throws Exception {
        String one = open(national);
        String two = open(national);
        jdbc.sql("""
                INSERT INTO llm_call (id, created_at, tenant_id, user_uuid, task, round, fallback, input_tokens, output_tokens,
                    cache_read_tokens, cache_write_tokens, cost_micro_usd, latency_ms, status, system_chars, tools_chars, user_chars)
                VALUES (gen_random_uuid(), '2026-01-20T01:00:00Z', 'north', CAST(:user AS uuid), 'CHAT', 0, false, 1999990, 0,
                    0, 0, 0, 0, 'OK', 0, 0, 0)""").param("user", national).update();
        org.mockito.Mockito.doAnswer(call -> {
            Thread.sleep(1000);
            return new Reply("refuse", json.valueToTree(Map.of("reason", "OFF_TOPIC", "text", "")), "", "test-model", 10, 5);
        }).when(llm).ask(any(), any(), any(), any());
        var pool = java.util.concurrent.Executors.newFixedThreadPool(2);
        try {
            var first = pool.submit(() -> send(national, one, Map.of("text", "hello")).andReturn().getResponse().getStatus());
            var second = pool.submit(() -> send(national, two, Map.of("text", "hello")).andReturn().getResponse().getStatus());
            assertThat(List.of(first.get(), second.get())).containsExactlyInAnyOrder(200, 429);
        } finally {
            pool.shutdown();
        }
        verify(llm, times(1)).ask(any(), any(), any(), any());
    }

    @Test
    void theModelIsToldWhichReportsTheRoleMayRun() throws Exception {
        String session = open(national);
        model("refuse", Map.of("reason", "PERSONAL_DATA", "text", ""));
        assertThat(say(national, session, "names of children").get("text").asString()).isNotBlank();
        assertThat(systems.getFirst()).contains("COVERAGE_BY_BOUNDARY").contains("personalColumnsHiddenFromThisUser");
        verify(llm).ask(eq(Task.CHAT), any(), any(), any());
    }

    @Test
    void numbersMustComeFromTheSource() {
        assertThat(Grounding.grounded("Cycle 2 of 12", "{\"cycle\":2,\"rows\":12}")).isTrue();
        assertThat(Grounding.grounded("Coverage is 62.5%", "62 and 5")).isFalse();
        assertThat(Grounding.plain("a\n<b>\tc", 10)).isEqualTo("a <b> c");
    }
}
