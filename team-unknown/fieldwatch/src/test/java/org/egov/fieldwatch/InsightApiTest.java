package org.egov.fieldwatch;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.jayway.jsonpath.JsonPath;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.function.Predicate;
import org.egov.fieldwatch.ai.InsightModel;
import org.egov.fieldwatch.ai.MadeUpHistory;
import org.egov.fieldwatch.ai.Reply;
import org.egov.fieldwatch.ai.Reply.Type;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;

/** The whole path from made-up flags to insights, with a made-up Claude. */
@SpringBootTest(properties = {"fieldwatch.ai.enabled=true", "fieldwatch.ai.first-run-ms=86400000", "fieldwatch.day=2026-01-15",
        "fieldwatch.tenant=aa"})
@AutoConfigureMockMvc
class InsightApiTest {
    private static EmbeddedPostgres postgres;

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) throws IOException {
        postgres = EmbeddedPostgres.start();
        registry.add("spring.datasource.url", () -> postgres.getJdbcUrl("postgres", "postgres"));
        registry.add("fieldwatch.auth.users", () -> String.join(",", List.of("s1", "s2", "d", "other").stream().map(u -> u + ":" + TestUsers.hash()).toList()));
    }

    @Autowired MockMvc mvc;
    @Autowired JdbcClient db;
    @MockBean InsightModel claude;
    final ObjectMapper mapper = new ObjectMapper();
    final List<String> sent = new ArrayList<>();
    Predicate<JsonNode> flagsToName;
    Type type;
    String summary;
    String supervisor;

    @BeforeEach
    void load() {
        db.sql("TRUNCATE outbox, flag_event, flag, assignment, ai_insight, ai_run").update();
        MadeUpHistory.load(db);
        sent.clear();
        flagsToName = f -> f.path("worker").asText().equals("W1");
        type = Type.FREQUENT;
        summary = "This is worth checking.";
        supervisor = null;
        reset(claude);
        when(claude.isOn()).thenReturn(true);
        when(claude.analyse(any())).thenAnswer(call -> {
            String facts = call.getArgument(0);
            sent.add(facts);
            List<String> refs = new ArrayList<>();
            mapper.readTree(facts).path("flags").forEach(f -> { if (flagsToName.test(f)) refs.add(f.path("ref").asText()); });
            return new InsightModel.Answer(new Reply(List.of(new Reply.Item(type, "A title", summary, "A cause", "An action", "Some coaching",
                    Reply.Confidence.HIGH, refs, Optional.ofNullable(supervisor)))), "made-up-model", 1, 1);
        });
    }

    ResultActions as(String user, org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder call) throws Exception {
        return mvc.perform(call.header("Authorization", "Bearer " + TestUsers.signIn(mvc, user)).contentType("application/json"));
    }

    ResultActions insights(String user) throws Exception {
        return as(user, get("/api/insights")).andExpect(status().isOk());
    }

    /** Starts a run as the district supervisor and waits until the worker thread is free again. */
    void run() throws Exception {
        await().until(() -> JsonPath.<Integer>read(as("d", post("/api/insights/run")).andExpect(status().isAccepted())
                .andReturn().getResponse().getContentAsString(), "$.started") == 1);
        await().until(() -> db.sql("SELECT count(*) FROM ai_run WHERE status = 'RUNNING'").query(Long.class).single() == 0
                && db.sql("SELECT count(*) FROM ai_run").query(Long.class).single() > 0);
        Thread.sleep(100);
    }

    long id(String user) throws Exception {
        return JsonPath.<Number>read(insights(user).andReturn().getResponse().getContentAsString(), "$.items[0].id").longValue();
    }

    @Test
    void claudeSeesLabelsButNoIdsAreasNamesOrNotes() throws Exception {
        run();
        assertThat(sent).hasSize(1);
        assertThat(sent.get(0)).contains("\"worker\":\"W1\"", "BULK_ENTRY", "\"minutes_to_finish\":55")
                .doesNotContain("W-made-up", "d1/", "\"s1\"", "\"s2\"", "Made-Up Name", "Entered together after the visits", "example.org", "keys");
    }

    @Test
    void anInsightReachesOnlyTheSupervisorsOfItsArea() throws Exception {
        run();
        insights("d").andExpect(jsonPath("$.ai_on").value(true)).andExpect(jsonPath("$.last_run.source").value("AI"))
                .andExpect(jsonPath("$.items.length()").value(1)).andExpect(jsonPath("$.items[0].source").value("AI"))
                .andExpect(jsonPath("$.items[0].area_path").value("d1/b1/a1/")).andExpect(jsonPath("$.items[0].flag_ids.length()").value(6));
        insights("s1").andExpect(jsonPath("$.items.length()").value(1));
        insights("s2").andExpect(jsonPath("$.items.length()").value(0));
        insights("other").andExpect(jsonPath("$.items.length()").value(0)).andExpect(jsonPath("$.last_run").isEmpty());
        as("s2", post("/api/insights/" + id("d") + "/decision").content("{\"decision\":\"ACCEPT\"}")).andExpect(status().isNotFound());
    }

    ResultActions digit(String user, String path, String rest) throws Exception {
        return mvc.perform(post("/insight/v1/" + path + "?tenantId=aa").contentType("application/json")
                .content(("{'RequestInfo':{'authToken':'" + TestUsers.signIn(mvc, user) + "'}" + rest + "}").replace('\'', '"')));
    }

    @Test
    void theHcmStyleCallsDoTheSame() throws Exception {
        digit("s1", "_create", "").andExpect(status().isForbidden()).andExpect(jsonPath("$.Errors[0].code").value("NOT_AUTHORIZED"));
        digit("d", "_search", "").andExpect(status().isOk()).andExpect(jsonPath("$.TotalCount").value(0)).andExpect(jsonPath("$.lastRun").isEmpty())
                .andExpect(jsonPath("$.aiOn").value(true)).andExpect(jsonPath("$.mayRun").value(true));
        digit("d", "_create", "").andExpect(status().isAccepted()).andExpect(jsonPath("$.started").value(1));
        await().until(() -> !insights("d").andReturn().getResponse().getContentAsString().contains("\"items\":[]"));
        long id = id("d");
        digit("s1", "_search", ",'Insight':{'status':'OPEN'}").andExpect(jsonPath("$.Insights[0].id").value(id)).andExpect(jsonPath("$.mayRun").value(false))
                .andExpect(jsonPath("$.Insights[0].areaPath").value("d1/b1/a1/")).andExpect(jsonPath("$.Insights[0].flagIds.length()").value(6))
                .andExpect(jsonPath("$.Insights[0].createdAt").isNumber()).andExpect(jsonPath("$.lastRun.startedAt").isNumber());
        String insight = ",'Insight':{'id':" + id + "},'workflow':{'action':";
        digit("s2", "_update", insight + "'ACCEPT'}").andExpect(jsonPath("$.Errors[0].code").value("NON_EXISTENT_ENTITY"));
        digit("s1", "_update", insight + "'REJECT'}").andExpect(status().isBadRequest()).andExpect(jsonPath("$.Errors[0].params[0]").value("workflow.reasonCode"));
        digit("s1", "_update", ",'Insight':{},'workflow':{'action':'ACCEPT'}").andExpect(jsonPath("$.Errors[0].params[0]").value("Insight.id"));
        digit("s1", "_update", insight + "'REJECT','reasonCode':'ALREADY_KNOWN','comments':'Seen'}").andExpect(status().isAccepted())
                .andExpect(jsonPath("$.Insight.status").value("REJECTED")).andExpect(jsonPath("$.Insight.comments").value("Seen"))
                .andExpect(jsonPath("$.Insight.decidedBy").value("s1"));
        digit("s1", "_update", insight + "'ACCEPT'}").andExpect(jsonPath("$.Errors[0].code").value("MISMATCHED_ROW_VERSION"));
        digit("s1", "_search", ",'Insight':{'status':'REJECTED'}").andExpect(jsonPath("$.TotalCount").value(1));
    }

    @Test
    void aSupportInsightIsSeenByTheDistrictOnly() throws Exception {
        type = Type.SUPPORT_NEEDED;
        supervisor = "S2";
        flagsToName = f -> f.path("supervisor").asText().equals("S2") && f.path("status").asText().equals("CLOSED");
        run();
        insights("d").andExpect(jsonPath("$.items[0].about_user").value("s2"));
        insights("s2").andExpect(jsonPath("$.items.length()").value(0));
        insights("s1").andExpect(jsonPath("$.items.length()").value(0));
    }

    @Test
    void inventedOrUnfairInsightsAreDropped() throws Exception {
        record Bad(Type type, String summary, String supervisor, Predicate<JsonNode> flags) {}
        Predicate<JsonNode> some = f -> f.path("worker").asText().equals("W1");
        for (Bad bad : List.of(new Bad(Type.FREQUENT, "It happened 987 times.", null, some), new Bad(Type.FREQUENT, "W1 did this.", null, some),
                new Bad(Type.FREQUENT, "This looks like fraud.", null, some), new Bad(Type.FREQUENT, "No flags named.", null, f -> false),
                new Bad(Type.SUPPORT_NEEDED, "Someone else's flags.", "S2", some),
                new Bad(Type.SUPPORT_NEEDED, "Only one flag.", "S1", f -> f.path("ref").asText().equals("F1")))) {
            db.sql("TRUNCATE ai_insight, ai_run").update();
            type = bad.type();
            summary = bad.summary();
            supervisor = bad.supervisor();
            flagsToName = bad.flags();
            run();
            assertThat(db.sql("SELECT dropped FROM ai_run").query(Integer.class).single()).as(bad.summary()).isEqualTo(1);
            insights("d").andExpect(jsonPath("$.items.length()").value(0));
        }
    }

    @Test
    void aRejectedInsightTeachesTheNextRunAndDoesNotComeBack() throws Exception {
        run();
        String path = "/api/insights/" + id("d") + "/decision";
        as("d", post(path).content("{\"decision\":\"REJECT\"}")).andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.fields[0]").value("reason_code"));
        as("d", post(path).content("{\"decision\":\"REJECT\",\"reason_code\":\"WRONG_CAUSE\",\"note\":\"private words\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("REJECTED")).andExpect(jsonPath("$.decided_by").value("d"));
        as("d", post(path).content("{\"decision\":\"ACCEPT\"}")).andExpect(status().isConflict());
        run();
        assertThat(sent).hasSize(2);
        assertThat(sent.get(1)).contains("\"decision\":\"REJECTED\"", "WRONG_CAUSE").doesNotContain("private words");
        insights("d").andExpect(jsonPath("$.items.length()").value(0));
    }

    @Test
    void unchangedFlagsAreNotSentAgain() throws Exception {
        run();
        run();
        verify(claude, times(1)).analyse(any());
        insights("d").andExpect(jsonPath("$.items.length()").value(1));
    }

    @Test
    void withoutClaudeTheStandardInsightsAreShownAndLabelled() throws Exception {
        reset(claude);
        when(claude.isOn()).thenReturn(true);
        when(claude.analyse(any())).thenThrow(new InsightModel.Unavailable("Claude answered with error 529", null));
        run();
        String body = insights("d").andExpect(jsonPath("$.last_run.problem").value("Claude answered with error 529"))
                .andReturn().getResponse().getContentAsString();
        assertThat(JsonPath.<List<String>>read(body, "$.items[*].source")).isNotEmpty().containsOnly("STANDARD");
        assertThat(JsonPath.<List<String>>read(body, "$.items[*].type"))
                .contains("FREQUENT", "COMPLEX_CASE", "WEAK_CLOSURE", "SUPPORT_NEEDED", "FALSE_ALARM_PATTERN");
        assertThat(db.sql("SELECT dropped FROM ai_run").query(Integer.class).single()).isZero();
    }

    @Test
    void aFieldSupervisorCannotStartARun() throws Exception {
        as("s1", post("/api/insights/run")).andExpect(status().isForbidden());
        mvc.perform(get("/api/insights")).andExpect(status().isUnauthorized());
        verify(claude, never()).analyse(any());
    }
}
