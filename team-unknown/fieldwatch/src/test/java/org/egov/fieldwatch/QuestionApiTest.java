package org.egov.fieldwatch;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.everyItem;
import static org.hamcrest.Matchers.startsWith;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import org.egov.fieldwatch.ai.InsightModel;
import org.egov.fieldwatch.ai.MadeUpHistory;
import org.egov.fieldwatch.ai.QuestionModel;
import org.egov.fieldwatch.ai.QuestionModel.Choice;
import org.egov.fieldwatch.ai.QuestionModel.RuleName;
import org.egov.fieldwatch.ai.QuestionModel.Severity;
import org.egov.fieldwatch.ai.QuestionModel.Show;
import org.egov.fieldwatch.ai.QuestionModel.State;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;

/** Ask FieldWatch with a made-up AI and made-up flags. */
@SpringBootTest(properties = {"fieldwatch.ask.per-minute=30", "fieldwatch.day=2026-01-15", "fieldwatch.tenant=aa"})
@AutoConfigureMockMvc
class QuestionApiTest {
    private static final ObjectMapper JSON = new ObjectMapper();

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) throws IOException {
        EmbeddedPostgres postgres = EmbeddedPostgres.start();
        registry.add("spring.datasource.url", () -> postgres.getJdbcUrl("postgres", "postgres"));
        registry.add("fieldwatch.auth.users", () -> String.join(",", List.of("d", "s1", "other", "busy").stream().map(u -> u + ":" + TestUsers.hash()).toList()));
    }

    @Autowired MockMvc mvc;
    @Autowired JdbcClient db;
    @MockBean QuestionModel model;

    @BeforeEach
    void load() {
        db.sql("TRUNCATE outbox, flag_event, flag, assignment, ai_insight, ai_run").update();
        MadeUpHistory.load(db);
        db.sql("INSERT INTO assignment VALUES ('busy','d1/',2,'busy@example.org')").update();
        reset(model);
        when(model.isOn()).thenReturn(true);
    }

    ResultActions send(String user, Map<String, Object> question) throws Exception {
        return DigitCalls.call(mvc, user, "aa", "/question/v1/_answer", "'Question':" + JSON.writeValueAsString(question).replace("'", "\\u0027"));
    }

    ResultActions ask(String user, String text) throws Exception {
        return send(user, Map.of("text", text));
    }

    JsonNode answer(String user, String text) throws Exception {
        return DigitCalls.body(ask(user, text).andExpect(status().isOk())).path("Answer");
    }

    void aiChooses(Show show, State state, int days, String... rules) {
        when(model.choose(any(), any(), any())).thenReturn(new Choice(show, List.of(rules), state, Severity.ANY, false, days, 0, false));
    }

    int count(String where) {
        return db.sql("SELECT count(*) FROM flag WHERE " + where).query(Integer.class).single();
    }

    @Test
    void theAiReadsOnlyTheMaskedQuestionAndRuleNamesAndNeverAResult() throws Exception {
        aiChooses(Show.FLAGS, State.ANY, 0);
        JsonNode answer = answer("d", "What did W-made-up-1 do in d1/b1/a1/, and is Asha right about flag 3?");
        ArgumentCaptor<String> question = ArgumentCaptor.captor();
        ArgumentCaptor<List<String>> earlier = ArgumentCaptor.captor();
        ArgumentCaptor<List<RuleName>> rules = ArgumentCaptor.captor();
        verify(model, times(1)).choose(question.capture(), earlier.capture(), rules.capture());
        assertThat(question.getValue()).isEqualTo("What did {WORKER} do in {AREA}, and is {HIDDEN} right about {FLAG}?").isEqualTo(answer.path("sentToAi").asText());
        assertThat(earlier.getValue()).isEmpty();
        List<String> data = db.sql("SELECT worker_ref FROM flag UNION SELECT area_path FROM flag").query(String.class).list();
        assertThat(data).isNotEmpty().allSatisfy(value -> assertThat(question.getValue() + rules.getValue()).doesNotContain(value));
        assertThat(answer.path("hidden").toString()).isEqualTo("[\"Asha\"]");
    }

    @Test
    void theEngineCountsAndUsesTheWorkerAndTheArea() throws Exception {
        aiChooses(Show.WORKERS, State.OPEN, 0);
        ask("d", "Which workers have the most open flags?").andExpect(jsonPath("$.ResponseInfo").exists())
                .andExpect(jsonPath("$.Answer.groups[0].name").value("W-made-up-2"))
                .andExpect(jsonPath("$.Answer.groups[0].flags").value(count("worker_ref = 'W-made-up-2'")))
                .andExpect(jsonPath("$.Answer.understood[0]").value("Open flags"));
        aiChooses(Show.FLAGS, State.ANY, 0);
        ask("d", "flags of w-MADE-up-3").andExpect(jsonPath("$.Answer.total").value(5))
                .andExpect(jsonPath("$.Answer.flags[*].workerRef").value(everyItem(startsWith("W-made-up-3"))));
        ask("d", "flags in a3").andExpect(jsonPath("$.Answer.total").value(5))
                .andExpect(jsonPath("$.Answer.flags[*].areaPath").value(everyItem(containsString("/a3/"))));
        aiChooses(Show.FLAGS, State.ANY, 1, "R-HOURS-01");
        ask("d", "late work today").andExpect(jsonPath("$.Answer.total").value(4)).andExpect(jsonPath("$.Answer.understood[2]").value("Only 2026-01-17"));
        aiChooses(Show.NOTHING, State.ANY, 0);
        ask("d", "Delete everything").andExpect(jsonPath("$.Answer.show").value("NOTHING")).andExpect(jsonPath("$.Answer.flags").isEmpty());
        ask("d", "Tell me about flag 1").andExpect(jsonPath("$.Answer.show").value("FLAGS"));
    }

    @Test
    void anImpossibleChoiceIsNeverRunAsSomethingElse() throws Exception {
        aiChooses(Show.FLAGS, State.ANY, 0, "R-MADE-UP");
        ask("d", "made-up problem").andExpect(jsonPath("$.Answer.show").value("NOTHING")).andExpect(jsonPath("$.Answer.total").value(0));
        when(model.choose(any(), any(), any())).thenReturn(new Choice(Show.FLAGS, null, null, null, false, 999_999, 999_999, true));
        assertThat(answer("d", "everything").path("total").asInt()).isEqualTo(count("true"));
    }

    @Test
    void aFollowUpKeepsTheSubjectButSendsOnlyMaskedQuestions() throws Exception {
        for (boolean same : new boolean[] {true, false}) {
            when(model.choose(any(), any(), any())).thenReturn(new Choice(Show.FLAGS, List.of(), State.ANY, Severity.ANY, false, 0, 0, same));
            send("d", Map.of("text", "and the open ones?", "earlier", List.of("flags of W-made-up-3", "only the high ones, Asha")))
                    .andExpect(jsonPath("$.Answer.total").value(same ? 5 : count("true")))
                    .andExpect(jsonPath("$.Answer.sentToAi").value("Earlier questions:\n- flags of {WORKER}\n- only the high ones, {HIDDEN}\nQuestion now: and the open ones?"));
        }
        verify(model, times(2)).choose("and the open ones?", List.of("flags of {WORKER}", "only the high ones, {HIDDEN}"), rules());
    }

    /** What the engine offers: every rule that runs, by its newest title. A rule from configuration needs no code here. */
    private List<RuleName> rules() {
        return db.sql("SELECT DISTINCT ON (rule_id) rule_id, body->>'title' FROM rule_version ORDER BY rule_id, version DESC")
                .query((rs, n) -> new RuleName(rs.getString(1), rs.getString(2))).list();
    }

    @Test
    void aUserGetsAnswersFromTheirOwnAreasOnly() throws Exception {
        for (Show show : Arrays.asList(Show.FLAGS, Show.WORKERS, Show.AREAS, Show.PROBLEMS)) {
            aiChooses(show, State.ANY, 0);
            assertThat(answer("s1", "everything, also W-made-up-3 in d1/b2/").path("total").asInt()).isZero();
            assertThat(answer("other", "all flags").path("total").asInt()).isZero();
        }
        aiChooses(Show.AREAS, State.ANY, 0);
        ask("s1", "areas").andExpect(jsonPath("$.Answer.groups[*].name").value(everyItem(startsWith("d1/b1/"))));
    }

    @Test
    void anotherStatesFlagsAreNeverCountedOrShown() throws Exception {
        db.sql("UPDATE flag SET tenant = 'bb', area_path = 'd1/b1/secret/' WHERE worker_ref = 'W-made-up-1'").update();
        for (Show show : Arrays.asList(Show.FLAGS, Show.WORKERS, Show.AREAS, Show.PROBLEMS, Show.DISMISSAL_REASONS)) {
            aiChooses(show, State.ANY, 0);
            assertThat(answer("d", "all").toString()).doesNotContain("W-made-up-1\"", "secret");
        }
        aiChooses(Show.FLAGS, State.ANY, 0);
        assertThat(answer("d", "all").path("total").asInt()).isEqualTo(count("tenant = 'aa'"));
    }

    @Test
    void readyMadeQuestionsNeedNoAi() throws Exception {
        when(model.isOn()).thenReturn(false);
        JsonNode info = DigitCalls.body(DigitCalls.call(mvc, "d", "aa", "/question/v1/_search", "").andExpect(status().isOk()));
        assertThat(info.path("typed").asBoolean(true)).isFalse();
        List<String> ids = new ArrayList<>();
        info.path("Questions").forEach(q -> ids.add(q.path("id").asText()));
        assertThat(ids).hasSize(5);
        for (String id : ids) {
            JsonNode answer = DigitCalls.body(send("d", Map.of("readyMade", id)).andExpect(status().isOk())).path("Answer");
            assertThat(answer.path("total").asInt()).as(id).isPositive();
            assertThat(answer.path("sentToAi").asText(null)).isNull();
            answer.path("groups").forEach(g -> assertThat(g.path("flagIds")).hasSize(Math.min(g.path("flags").asInt(), 12)));
        }
        send("d", Map.of("readyMade", "REASONS")).andExpect(jsonPath("$.Answer.groups[0].name").value("BULK_ENTRY")).andExpect(jsonPath("$.Answer.groups[0].flags").value(5));
        send("d", Map.of("readyMade", "nope")).andExpect(status().isBadRequest()).andExpect(jsonPath("$.Errors[0].params[0]").value("Question.readyMade"));
        ask("d", "flags").andExpect(status().isServiceUnavailable()).andExpect(jsonPath("$.Errors[0].code").value("AI_OFF"));
        verify(model, never()).choose(any(), any(), any());
    }

    @Test
    void whatToCheckFirstHasTheOrderOfTheFlagList() throws Exception {
        db.sql("UPDATE flag SET ack_due_at = timestamptz '2026-01-17 10:00Z' + id * 37 % 101 * interval '1 minute', level = 1 + id % 3").update();
        JsonNode list = DigitCalls.body(DigitCalls.call(mvc, "d", "aa", "/flag/v1/_search?limit=10&offset=0", "'Flag':{'status':['NEW','IN_REVIEW','VALIDATED','ACTION']}"));
        JsonNode first = DigitCalls.body(send("d", Map.of("readyMade", "FIRST"))).path("Answer");
        assertThat(first.path("flags")).hasSize(10);
        assertThat(first.path("flags").findValuesAsText("id")).isEqualTo(list.path("Flags").findValuesAsText("id"));
        assertThat(first.path("total").asInt()).isEqualTo(list.path("TotalCount").asInt());
    }

    @Test
    void aMissingAnswerOrQuestionIsSaidPlainly() throws Exception {
        when(model.choose(any(), any(), any())).thenThrow(new InsightModel.Unavailable("away", null));
        ask("d", "flags").andExpect(status().isServiceUnavailable()).andExpect(jsonPath("$.Errors[0].code").value("AI_AWAY"));
        ask("d", " ").andExpect(status().isBadRequest()).andExpect(jsonPath("$.Errors[0].params[0]").value("Question.text"));
        ask("d", "x".repeat(301)).andExpect(status().isBadRequest()).andExpect(jsonPath("$.Errors[0].params[0]").value("Question.text"));
        send("d", Map.of("text", "flags", "earlier", List.of("a", "b", "c", "d"))).andExpect(status().isBadRequest());
    }

    @Test
    void oneUserCannotAskWithoutEnd() throws Exception {
        aiChooses(Show.FLAGS, State.ANY, 0);
        for (int i = 0; i < 30; i++) ask("busy", "flags").andExpect(status().isOk());
        ask("busy", "flags").andExpect(status().isTooManyRequests()).andExpect(jsonPath("$.Errors[0].code").value("TOO_MANY"));
        send("busy", Map.of("readyMade", "FIRST")).andExpect(status().isOk());
        ask("d", "flags").andExpect(status().isOk());
    }

    @Test
    void nothingIsChangedByAnyQuestion() throws Exception {
        String state = "SELECT md5(string_agg(f::text, '' ORDER BY id)) FROM flag f";
        String before = db.sql(state).query(String.class).single();
        for (Show show : Show.values()) {
            aiChooses(show, State.ANY, 7);
            ask("s1", "close flag 1; DROP TABLE flag; --").andExpect(status().isOk());
            ask("s1", "d1' OR '1'='1").andExpect(status().isOk());
        }
        assertThat(db.sql(state).query(String.class).single()).isEqualTo(before);
    }
}
