package org.egov.fieldwatch;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.everyItem;
import static org.hamcrest.Matchers.startsWith;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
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
import org.egov.fieldwatch.ai.Asker;
import org.egov.fieldwatch.ai.InsightModel;
import org.egov.fieldwatch.ai.MadeUpHistory;
import org.egov.fieldwatch.ai.QuestionModel;
import org.egov.fieldwatch.ai.QuestionModel.Choice;
import org.egov.fieldwatch.ai.QuestionModel.RuleName;
import org.egov.fieldwatch.ai.QuestionModel.Severity;
import org.egov.fieldwatch.ai.QuestionModel.Show;
import org.egov.fieldwatch.ai.QuestionModel.Sort;
import org.egov.fieldwatch.ai.QuestionModel.State;
import org.egov.fieldwatch.auth.Viewer;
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
@SpringBootTest(properties = {"fieldwatch.ask.per-minute=60", "fieldwatch.day=2026-01-15", "fieldwatch.tenant=aa"})
@AutoConfigureMockMvc
class QuestionApiTest {
    private static final ObjectMapper JSON = new ObjectMapper();

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) throws IOException {
        EmbeddedPostgres postgres = EmbeddedPostgres.start();
        registry.add("spring.datasource.url", () -> postgres.getJdbcUrl("postgres", "postgres"));
        registry.add("fieldwatch.auth.users", () -> String.join(",", List.of("d", "s1", "s2", "other", "busy", "boss").stream().map(u -> u + ":" + TestUsers.hash()).toList()));
    }

    @Autowired MockMvc mvc;
    @Autowired JdbcClient db;
    @Autowired Asker asker;
    @MockBean QuestionModel model;

    @BeforeEach
    void load() {
        db.sql("TRUNCATE outbox, flag_event, flag, assignment, ai_insight, ai_run").update();
        MadeUpHistory.load(db);
        db.sql("UPDATE flag SET level = 2").update(); // reported, so everyone above can ask about them
        db.sql("INSERT INTO assignment VALUES ('busy','d1/',2,'busy@example.org'), ('boss','d1/',3,'boss@example.org')").update();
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
        when(model.choose(any(), any(), any(), any())).thenReturn(new Choice(show, List.of(rules), state, Severity.ANY, false, false, days, 0, 0, Sort.USUAL, false, false));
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
        verify(model, times(1)).choose(question.capture(), earlier.capture(), rules.capture(), any());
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
    void howManyGetsANumberAndOtherQuestionsStartWithThreeRows() throws Exception {
        when(model.choose(any(), any(), any(), any())).thenReturn(new Choice(Show.FLAGS, List.of(), State.ANY, Severity.HIGH, false, false, 0, 0, 0, Sort.USUAL, false, true));
        int high = count("severity = 'high'");
        ask("d", "How many high flags are there?").andExpect(jsonPath("$.Answer.text").value(high + " high flags.")).andExpect(jsonPath("$.Answer.total").value(high))
                .andExpect(jsonPath("$.Answer.flags").isEmpty()).andExpect(jsonPath("$.Answer.next").isEmpty());
        long one = db.sql("SELECT min(id) FROM flag").query(Long.class).single();
        ask("d", "How many times was flag " + one + " looked at?").andExpect(jsonPath("$.Answer.flags.length()").value(1)); // one flag is always shown
        when(model.choose(any(), any(), any(), any())).thenReturn(new Choice(Show.WORKERS, List.of(), State.ANY, Severity.ANY, false, false, 0, 0, 0, Sort.USUAL, false, true));
        ask("d", "How many workers have flags?").andExpect(jsonPath("$.Answer.text").value(
                db.sql("SELECT count(DISTINCT worker_ref) FROM flag").query(Integer.class).single() + " workers."))
                .andExpect(jsonPath("$.Answer.groups").isEmpty());
        ask("other", "How many workers have flags?").andExpect(jsonPath("$.Answer.text").value("None in your areas."));

        aiChooses(Show.FLAGS, State.ANY, 0);
        ask("d", "flags").andExpect(jsonPath("$.Answer.first").value(3)).andExpect(jsonPath("$.Answer.flags.length()").value(10));
        aiChooses(Show.DAYS, State.ANY, 0);
        ask("d", "is it getting better?").andExpect(jsonPath("$.Answer.first").value(10));
        when(model.choose(any(), any(), any(), any())).thenReturn(new Choice(Show.FLAGS, List.of(), State.ANY, Severity.ANY, false, false, 0, 0, 5, Sort.NEWEST, false, false));
        ask("d", "the 5 newest flags").andExpect(jsonPath("$.Answer.first").value(5)).andExpect(jsonPath("$.Answer.flags.length()").value(5));
        when(model.choose(any(), any(), any(), any())).thenReturn(new Choice(Show.WORKERS, List.of(), State.ANY, Severity.ANY, false, false, 0, 0, 1, Sort.USUAL, false, false));
        JsonNode most = answer("d", "Which worker has the most flags?"); // a name, and the others can be opened
        assertThat(most.path("first").asInt()).isZero();
        assertThat(most.path("groups").size()).isGreaterThan(1);
        assertThat(most.path("text").asText()).isEqualTo(most.at("/groups/0/name").asText() + ", with " + most.at("/groups/0/flags").asText() + " flags.");
        ask("d", "Which workers have the most flags?").andExpect(jsonPath("$.Answer.first").value(3)); // also when the model chose one
        when(model.choose(any(), any(), any(), any())).thenReturn(new Choice(Show.FLAGS, List.of(), State.OPEN, Severity.ANY, false, false, 0, 0, 1, Sort.NEWEST, false, false));
        ask("d", "the newest open flag").andExpect(jsonPath("$.Answer.first").value(1))
                .andExpect(jsonPath("$.Answer.text").value("The newest of " + count("status NOT IN ('DISMISSED', 'CLOSED')") + " open flags."));
    }

    /** The engine puts right what a small model often gets wrong. */
    @Test
    void yesterdayIsYesterdayAndEveryRuleIsNoChoice() throws Exception {
        aiChooses(Show.FLAGS, State.ANY, 1, rules().stream().map(RuleName::rule).toArray(String[]::new)); // one day, counted from today
        JsonNode understood = answer("d", "All flags from yesterday").path("understood");
        assertThat(understood).extracting(JsonNode::asText).containsExactly("All flags", "Only 2026-01-16");
        when(model.choose(any(), any(), any(), any())).thenReturn(new Choice(Show.WORKERS, List.of(), State.ANY, Severity.ANY, false, false, 0, 0, 0, Sort.LARGEST, false, false));
        assertThat(answer("d", "Who has the most?").path("understood")).extracting(JsonNode::asText).containsExactly("All flags", "By worker");
    }

    @Test
    void whatIsNotAboutFlagsIsRefusedPlainly() throws Exception {
        aiChooses(Show.NOTHING, State.ANY, 0);
        ask("d", "What is the capital of a country?")
                .andExpect(jsonPath("$.Answer.text").value(startsWith(
                        "I only have information about this campaign: its flags and its numbers, such as how many visits were recorded. I don't have any other context.")))
                .andExpect(jsonPath("$.Answer.total").value(0)).andExpect(jsonPath("$.Answer.understood").isEmpty()).andExpect(jsonPath("$.Answer.next").isEmpty());
    }

    @Test
    void anImpossibleChoiceIsNeverRunAsSomethingElse() throws Exception {
        aiChooses(Show.FLAGS, State.ANY, 0, "R-MADE-UP");
        ask("d", "made-up problem").andExpect(jsonPath("$.Answer.show").value("NOTHING")).andExpect(jsonPath("$.Answer.total").value(0));
        when(model.choose(any(), any(), any(), any())).thenReturn(new Choice(Show.FLAGS, null, null, null, false, false, 999_999, 0, 999_999, null, true, false));
        assertThat(answer("d", "everything").path("total").asInt()).isEqualTo(count("true"));
    }

    @Test
    void aFollowUpKeepsTheSubjectButSendsOnlyMaskedQuestions() throws Exception {
        for (boolean same : new boolean[] {true, false}) {
            when(model.choose(any(), any(), any(), any())).thenReturn(new Choice(Show.FLAGS, List.of(), State.ANY, Severity.ANY, false, false, 0, 0, 0, Sort.USUAL, same, false));
            send("d", Map.of("text", "and the open ones?", "earlier", List.of("flags of W-made-up-3", "only the high ones, Asha")))
                    .andExpect(jsonPath("$.Answer.total").value(same ? 5 : count("true")))
                    .andExpect(jsonPath("$.Answer.sentToAi").value("Earlier questions:\n- flags of {WORKER}\n- only the high ones, {HIDDEN}\nQuestion now: and the open ones?"));
        }
        verify(model, times(2)).choose(eq("and the open ones?"), eq(List.of("flags of {WORKER}", "only the high ones, {HIDDEN}")), eq(rules()), any());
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
        db.sql("UPDATE flag SET ack_due_at = timestamptz '2020-01-01 10:00Z' WHERE id % 2 = 0").update();
        assertThat(DigitCalls.body(DigitCalls.call(mvc, "d", "aa", "/question/v1/_search", "")).path("typed").asBoolean(true)).isFalse();
        List<String> ids = new ArrayList<>(offered("d"));
        ids.addAll(List.of("WORKERS", "AREAS", "PROBLEMS"));
        for (int i = 0; i < ids.size(); i++) {
            String id = ids.get(i);
            JsonNode answer = DigitCalls.body(send("d", Map.of("readyMade", id)).andExpect(status().isOk())).path("Answer");
            assertThat(answer.path("total").asInt()).as(id).isPositive();
            assertThat(answer.path("sentToAi").asText(null)).isNull();
            answer.path("next").findValuesAsText("id").stream().filter(next -> !ids.contains(next)).forEach(ids::add);
            answer.path("groups").forEach(g -> assertThat(g.path("flagIds")).hasSize(Math.min(g.path("flags").asInt(), 12)));
        }
        assertThat(ids).hasSizeGreaterThan(15);
        for (String wrong : List.of("nope", "WORKER", "FIRST:x")) send("d", Map.of("readyMade", wrong)).andExpect(status().isBadRequest());
        send("d", Map.of("readyMade", "REASONS")).andExpect(jsonPath("$.Answer.groups[0].name").value("BULK_ENTRY")).andExpect(jsonPath("$.Answer.groups[0].flags").value(5));
        send("d", Map.of("readyMade", "nope")).andExpect(status().isBadRequest()).andExpect(jsonPath("$.Errors[0].params[0]").value("Question.readyMade"));
        ask("d", "flags").andExpect(status().isServiceUnavailable()).andExpect(jsonPath("$.Errors[0].code").value("AI_OFF"));
        verify(model, never()).choose(any(), any(), any(), any());
    }

    private List<String> offered(String user) throws Exception {
        return DigitCalls.body(DigitCalls.call(mvc, user, "aa", "/question/v1/_search", "").andExpect(status().isOk())).path("Questions").findValuesAsText("id");
    }

    private List<String> names(String user, Map<String, Object> question) throws Exception {
        return DigitCalls.body(send(user, question).andExpect(status().isOk())).path("Answer").path("groups").findValuesAsText("name");
    }

    @Test
    void theOfferedQuestionsFollowTheUsersOwnFlags() throws Exception {
        assertThat(offered("d")).contains("SUPERVISORS", "WORKER:W-made-up-2", "AREA:d1/b2/", "SUBAREAS", "DAYS", "REASONS").doesNotContain("OVERDUE");
        assertThat(offered("s2")).contains("WORKER:W-made-up-4").doesNotContain("SUPERVISORS", "REASONS").noneMatch(id -> id.contains("b1"));
        assertThat(offered("other")).containsExactly("FIRST", "VISITS", "SUPERVISORS");
        db.sql("UPDATE flag SET status = 'CLOSED' WHERE worker_ref = 'W-made-up-2'").update();
        db.sql("UPDATE flag SET ack_due_at = timestamptz '2020-01-01 10:00Z' WHERE status = 'NEW'").update();
        assertThat(offered("d")).contains("OVERDUE").doesNotContain("WORKER:W-made-up-2");
    }

    @Test
    void aSupervisorLooksDownOnly() throws Exception {
        Map<String, Object> below = Map.of("readyMade", "SUPERVISORS");
        assertThat(names("d", below)).containsExactlyInAnyOrder("s1", "s2");
        assertThat(names("boss", below)).containsExactlyInAnyOrder("d", "busy");
        aiChooses(Show.SUPERVISORS, State.ANY, 0);
        assertThat(names("boss", Map.of("text", "supervisors in b1"))).containsExactlyInAnyOrder("d", "busy", "s1");
        for (Show show : List.of(Show.SUPERVISORS, Show.OUTSIDE)) {
            aiChooses(show, State.ANY, 0);
            ask("s1", "how are the other supervisors doing?").andExpect(jsonPath("$.Answer.show").value("OUTSIDE")).andExpect(jsonPath("$.Answer.total").value(0))
                    .andExpect(jsonPath("$.Answer.text").value(containsString("in your own areas")));
        }
        send("s1", Map.of("readyMade", "AREA:d1/b2/")).andExpect(jsonPath("$.Answer.total").value(0));
        send("s1", Map.of("readyMade", "WORKER:W-made-up-3")).andExpect(jsonPath("$.Answer.total").value(0));
        reset(model);
        when(model.isOn()).thenReturn(true);
        ask("s1", "What is going on in b2?").andExpect(jsonPath("$.Answer.show").value("OUTSIDE"))
                .andExpect(jsonPath("$.Answer.text").value(startsWith("b2 is not in your areas")));
        verify(model, never()).choose(any(), any(), any(), any());
    }

    @Test
    void whatIsNotReportedYetIsOnlyForTheFieldSupervisor() throws Exception {
        aiChooses(Show.FLAGS, State.ANY, 0);
        int all = count("starts_with(area_path, 'd1/b1/')"), one = db.sql("SELECT min(id) FROM flag WHERE starts_with(area_path, 'd1/b1/')").query(Integer.class).single();
        db.sql("UPDATE flag SET level = 1 WHERE id <> ?").param(one).update();
        ask("d", "flags").andExpect(jsonPath("$.Answer.total").value(1)).andExpect(jsonPath("$.Answer.flags[0].id").value(one));
        ask("s1", "flags").andExpect(jsonPath("$.Answer.total").value(all));
    }

    @Test
    void areasAreComparedOneLevelDown() throws Exception {
        aiChooses(Show.SUBAREAS, State.ANY, 0);
        assertThat(names("d", Map.of("text", "compare my areas"))).containsExactlyInAnyOrder("d1/b1/", "d1/b2/");
        assertThat(names("d", Map.of("text", "compare the areas in b1"))).containsExactlyInAnyOrder("d1/b1/a1/", "d1/b1/a2/");
        assertThat(names("s2", Map.of("text", "compare my areas"))).containsExactlyInAnyOrder("d1/b2/a3/", "d1/b2/a4/");
        send("d", Map.of("readyMade", "SUBAREAS")).andExpect(jsonPath("$.Answer.next[0].id").value(startsWith("INSIDE:d1/b")));
        send("s2", Map.of("readyMade", "SUBAREAS")).andExpect(jsonPath("$.Answer.next[0].id").value(startsWith("AREA:d1/b2/a")));
        assertThat(names("d", Map.of("readyMade", "INSIDE:d1/b1/"))).containsExactly("d1/b1/a2/", "d1/b1/a1/");
        db.sql("INSERT INTO assignment VALUES ('s1','d1/b2/a3/',1,'s1@example.org')").update();
        assertThat(names("s1", Map.of("text", "compare my areas"))).containsExactlyInAnyOrder("d1/b1/", "d1/b2/a3/");
    }

    @Test
    void daysCanBeNamedOrCountedBack() throws Exception {
        aiChooses(Show.DAYS, State.ANY, 0);
        assertThat(names("d", Map.of("text", "flags since 15 January"))).containsExactly("2026-01-17", "2026-01-16", "2026-01-15");
        assertThat(names("d", Map.of("text", "flags of 13 to 14 January"))).containsExactly("2026-01-14", "2026-01-13");
        when(model.choose(any(), any(), any(), any())).thenReturn(new Choice(Show.DAYS, List.of(), State.ANY, Severity.ANY, false, false, 0, 1, 0, Sort.USUAL, false, false));
        assertThat(names("d", Map.of("text", "and yesterday?"))).containsExactly("2026-01-16");
    }

    /** Whatever the AI combines runs, and shows a field supervisor nothing from another block. */
    @Test
    void everyCombinationStaysInTheUsersAreas() throws Exception {
        db.sql("UPDATE flag SET ack_due_at = timestamptz '2020-01-01 10:00Z' WHERE id % 2 = 0").update();
        Viewer s1 = new Viewer("s1", List.of(new Viewer.Area("d1/b1/", 1)));
        for (Show show : Show.values()) {
            for (Sort sort : Sort.values()) {
                for (State state : State.values()) {
                    boolean odd = state.ordinal() % 2 == 1;
                    when(model.choose(any(), any(), any(), any())).thenReturn(
                            new Choice(show, odd ? List.of() : List.of("R-RATE-01"), state, Severity.ANY, false, odd, 0, 0, 0, sort, false, false));
                    String text = asker.ask("anything", List.of(), s1).toString();
                    assertThat(text).as("%s %s %s", show, sort, state).doesNotContain("b2", "W-made-up-3", "s2");
                }
            }
        }
    }

    @Test
    void whatToCheckFirstHasTheOrderOfTheFlagList() throws Exception {
        db.sql("UPDATE flag SET ack_due_at = timestamptz '2026-01-17 10:00Z' + id * 37 % 101 * interval '1 minute'").update();
        JsonNode list = DigitCalls.body(DigitCalls.call(mvc, "d", "aa", "/flag/v1/_search?limit=10&offset=0", "'Flag':{'status':['NEW','IN_REVIEW','VALIDATED','ACTION']}"));
        JsonNode first = DigitCalls.body(send("d", Map.of("readyMade", "FIRST"))).path("Answer");
        assertThat(first.path("flags")).hasSize(10);
        assertThat(first.path("flags").findValuesAsText("id")).isEqualTo(list.path("Flags").findValuesAsText("id"));
        assertThat(first.path("total").asInt()).isEqualTo(list.path("TotalCount").asInt());
    }

    @Test
    void aMissingAnswerOrQuestionIsSaidPlainly() throws Exception {
        when(model.choose(any(), any(), any(), any())).thenThrow(new InsightModel.Unavailable("away", null));
        ask("d", "flags").andExpect(status().isServiceUnavailable()).andExpect(jsonPath("$.Errors[0].code").value("AI_AWAY"));
        ask("d", " ").andExpect(status().isBadRequest()).andExpect(jsonPath("$.Errors[0].params[0]").value("Question.text"));
        ask("d", "x".repeat(301)).andExpect(status().isBadRequest()).andExpect(jsonPath("$.Errors[0].params[0]").value("Question.text"));
        send("d", Map.of("text", "flags", "earlier", List.of("a", "b", "c", "d"))).andExpect(status().isBadRequest());
    }

    @Test
    void oneUserCannotAskWithoutEnd() throws Exception {
        aiChooses(Show.FLAGS, State.ANY, 0);
        for (int i = 0; i < 60; i++) ask("busy", "flags").andExpect(status().isOk());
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
