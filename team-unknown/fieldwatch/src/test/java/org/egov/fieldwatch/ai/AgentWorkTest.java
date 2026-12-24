package org.egov.fieldwatch.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Function;
import org.egov.fieldwatch.DigitCalls;
import org.egov.fieldwatch.TestUsers;
import org.egov.fieldwatch.ai.DayAdvice.Advice;
import org.egov.fieldwatch.ai.FlagOrder.Assessment;
import org.egov.fieldwatch.ai.FlagOrder.Priority;
import org.egov.fieldwatch.ai.MaskedFlags.Because;
import org.egov.fieldwatch.engine.CampaignHistory;
import org.egov.fieldwatch.engine.MadeUpCampaign;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.ApplicationContext;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.yaml.snakeyaml.Yaml;

/** The order of flags and the advice for the day, on made-up campaign days and with a made-up agent. */
@SpringBootTest(properties = {"fieldwatch.campaign=second", "fieldwatch.day=2026-01-15", "fieldwatch.tenant=made-up-state", "fieldwatch.agent.show-flag-order=true",
        "fieldwatch.agent.every=1h"})
@AutoConfigureMockMvc
class AgentWorkTest {
    private static final LocalDate DAY = LocalDate.parse("2026-01-15"), BEFORE = DAY.minusDays(1);
    private static EmbeddedPostgres postgres;

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) throws IOException {
        postgres = EmbeddedPostgres.start();
        registry.add("spring.datasource.url", () -> postgres.getJdbcUrl("postgres", "postgres"));
        registry.add("fieldwatch.auth.users", () -> "cm:" + TestUsers.hash() + ",s1:" + TestUsers.hash() + ",s2:" + TestUsers.hash());
    }

    @Autowired MockMvc mvc;
    @Autowired JdbcClient db;
    @Autowired ApplicationContext app;
    @Autowired FlagOrder order;
    @Autowired DayAdvice advice;
    @MockBean AgentWork schedule; // the tests start the work themselves, so the engine's own timer must not
    @MockBean AgentClient agent;
    @MockBean CampaignHistory history;
    final ObjectMapper mapper = new ObjectMapper();
    final List<JsonNode> sent = new ArrayList<>();

    @BeforeEach
    void campaign() {
        db.sql("TRUNCATE outbox, flag_event, flag, assignment, flag_order, usual_day, day_advice_run, day_advice").update();
        db.sql("INSERT INTO assignment VALUES ('cm','d1/',3,'cm@example.org'), ('s1','d1/b1/',1,'s1@example.org'), ('s2','d1/b2/',1,'s2@example.org')").update();
        MadeUpCampaign.run(app, DAY, "second", 1);
        db.sql("UPDATE flag SET level = 2").update(); // reported, so the campaign manager can read the list
        reset(agent, history);
        when(agent.isOn()).thenReturn(true);
        sent.clear();
    }

    JsonNode as(String user, String path) throws Exception {
        return mapper.readTree(mvc.perform(get(path).header("Authorization", "Bearer " + TestUsers.signIn(mvc, user))).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString());
    }

    JsonNode digit(String user, String path, String rest) throws Exception {
        return DigitCalls.body(DigitCalls.call(mvc, user, "made-up-state", path, rest).andExpect(status().isOk()));
    }

    JsonNode advice(String user) throws Exception {
        return digit(user, "/advice/v1/_search", "");
    }

    // ---- Order of flags ----

    void orders(Function<JsonNode, Assessment> answer) {
        when(agent.ask(eq("/fieldwatch-agent/flag/v1/_prioritize"), any(), eq(FlagOrder.Answer.class))).thenAnswer(call -> {
            JsonNode body = mapper.readTree(call.<String>getArgument(1));
            sent.add(body);
            List<Assessment> all = new ArrayList<>();
            body.path("flags").forEach(f -> all.add(answer.apply(f)));
            return new FlagOrder.Answer(all);
        });
    }

    static Assessment says(JsonNode flag, Priority priority, Because... because) {
        return new Assessment(flag.path("ref").asText(), priority, List.of(because));
    }

    /** The far ones first. All other high flags "later", which the engine must not accept. */
    static Assessment farFirst(JsonNode f) {
        return f.path("band").asText().equals("UP_TO_1_5X") ? says(f, Priority.LATER, Because.JUST_ABOVE_LIMIT) : says(f, Priority.FIRST, Because.FAR_ABOVE_LIMIT);
    }

    @Test
    void theListFollowsTheSuggestion() throws Exception {
        orders(AgentWorkTest::farFirst);
        order.refresh();
        JsonNode page = as("cm", "/api/flags?sort=suggested&rule_id=R-RATE-01");
        assertThat(page.path("suggested_order").asBoolean()).isTrue();
        assertThat(page.path("items").findValuesAsText("priority")).startsWith("FIRST", "FIRST", "FIRST", "NORMAL").doesNotContain("LATER");
        assertThat(page.path("items").path(0).path("because").toString()).isEqualTo("[\"FAR_ABOVE_LIMIT\"]");
        JsonNode list = digit("cm", "/flag/v1/_search?limit=50&offset=0", "'Flag':{'ruleId':['R-RATE-01'],'sortBy':'SUGGESTED'}");
        assertThat(list.path("suggestedOrder").asBoolean()).isTrue();
        assertThat(list.path("Flags").findValuesAsText("id")).as("the same order in both calls").isEqualTo(page.path("items").findValuesAsText("id"));
        assertThat(list.path("Flags").path(0).path("because").toString()).isEqualTo("[\"FAR_ABOVE_LIMIT\"]");
        List<String> usual = as("cm", "/api/flags").path("items").findValuesAsText("id");
        assertThat(usual).as("nothing is hidden").hasSameSizeAs(as("cm", "/api/flags?sort=suggested").path("items").findValuesAsText("id"));
        mvc.perform(get("/api/flags?sort=x").header("Authorization", "Bearer " + TestUsers.signIn(mvc, "cm"))).andExpect(status().isUnprocessableEntity());
    }

    @Test
    void overdueFlagsStayOnTopAndStartedOnesLoseTheSuggestion() throws Exception {
        orders(AgentWorkTest::farFirst);
        order.refresh();
        JsonNode items = as("cm", "/api/flags?sort=suggested").path("items");
        long last = items.path(items.size() - 1).path("id").asLong(), first = items.path(0).path("id").asLong();
        db.sql("UPDATE flag SET ack_due_at = '2026-01-01T00:00:00Z' WHERE id = ?").param(last).update();
        db.sql("UPDATE flag SET status = 'IN_REVIEW', ack_due_at = NULL WHERE id = ?").param(first).update();
        JsonNode now = as("cm", "/api/flags?sort=suggested").path("items");
        assertThat(now.path(0).path("id").asLong()).isEqualTo(last);
        now.forEach(f -> {
            if (f.path("id").asLong() == first) assertThat(f.path("priority").isNull()).isTrue();
        });
    }

    @Test
    void onlyMaskedFieldsAreSentAndTheSameQuestionOnlyOnce() throws Exception {
        orders(f -> says(f, Priority.NORMAL, Because.LITTLE_HISTORY));
        order.refresh();
        order.refresh();
        assertThat(sent).hasSize(1);
        assertThat(sent.get(0).path("flags").size()).as("flags that look the same are sent once").isLessThan(as("cm", "/api/flags").path("total").asInt());
        assertThat(sent.get(0).toString()).doesNotContain("made-up", "W-", "d1/", "2026", "second", "\"47\"", ":47", ":21,");
        matchesTheContract(sent.get(0), "FlagAssessmentRequest");
        // Decisions change what a flag looks like, so the agent is asked again.
        MadeUpCampaign.decide(db, "second");
        db.sql("UPDATE flag SET status = 'NEW' WHERE id = (SELECT min(id) FROM flag WHERE status = 'DISMISSED')").update();
        order.refresh();
        assertThat(sent).hasSize(2);
        assertThat(sent.get(1).path("flags").findValuesAsText("history")).contains("OFTEN_DISMISSED");
    }

    @Test
    void aFalseReasonIsDroppedAndNotAskedAgain() throws Exception {
        orders(f -> f.path("ref").asText().equals("F1") ? null : says(f, Priority.FIRST, Because.OFTEN_CONFIRMED));
        order.refresh();
        order.refresh();
        assertThat(as("cm", "/api/flags").path("items").findValuesAsText("priority")).containsOnly("NORMAL");
        assertThat(sent).hasSize(1);
    }

    @Test
    void withoutTheAgentTheListIsAsBefore() throws Exception {
        orders(AgentWorkTest::farFirst);
        order.refresh();
        when(agent.isOn()).thenReturn(false);
        JsonNode page = as("cm", "/api/flags?sort=suggested");
        assertThat(page.path("suggested_order").asBoolean()).isFalse();
        assertThat(page.path("items").findValuesAsText("priority")).containsOnly("null");
        assertThat(page.path("items").findValuesAsText("id")).isEqualTo(as("cm", "/api/flags").path("items").findValuesAsText("id"));
        order.refresh();
        assertThat(sent).hasSize(1);
    }

    // ---- Advice for the day ----

    void yesterday() {
        when(history.before(anyInt())).thenReturn(List.of(BEFORE, BEFORE.minusDays(1)));
        when(history.load(BEFORE)).thenReturn(MadeUpCampaign.deliveries(BEFORE, 2));
        db.sql("INSERT INTO usual_day SELECT 'made-up-state', 'first', id, 1, 2, 400, now() FROM unnest(ARRAY['R-DAY-01','R-SPAN-01']) AS p(id)").update();
        db.sql("INSERT INTO usual_day VALUES ('another-state', 'x', 'R-AREAS-01', 0, 0, 400, now() + interval '1 day')").update();
    }

    void advises(String title, String message, String... only) {
        when(agent.ask(eq("/fieldwatch-agent/advice/v1/_create"), any(), eq(DayAdvice.Answer.class))).thenAnswer(call -> {
            JsonNode body = mapper.readTree(call.<String>getArgument(1));
            sent.add(body);
            List<Advice> all = new ArrayList<>();
            body.path("areas").forEach(a -> {
                if (only.length == 0 || only[0].equals(a.path("ref").asText())) {
                    all.add(new Advice(a.path("ref").asText(), List.of(a.path("signals").path(0).path("ref").asText()), title, message, "Talk to the team."));
                }
            });
            return new DayAdvice.Answer(all);
        });
    }

    @Test
    void eachSupervisorGetsAdviceForTheirOwnArea() throws Exception {
        yesterday();
        advises("Busy day", "The usual worker did more than before.");
        assertThat(advice("s1").path("forDay").isNull()).as("not made yet").isTrue();
        advice.prepare();
        advice.prepare();
        assertThat(sent).as("made once").hasSize(1);
        JsonNode mine = advice("s1");
        assertThat(mine.path("fromDay").asText()).isEqualTo("2026-01-14");
        assertThat(mine.path("comparedWith").asText()).isEqualTo("LAST_CAMPAIGN");
        assertThat(mine.path("Advice")).singleElement().satisfies(i -> {
            assertThat(i.path("areaPath").asText()).isEqualTo("d1/b1/");
            assertThat(i.path("source").asText()).isEqualTo("AI");
        });
        assertThat(mine.path("sent").isNull()).isTrue();
        JsonNode manager = advice("cm");
        assertThat(manager.path("Advice")).hasSize(2);
        assertThat(mapper.readTree(manager.path("sent").asText())).isEqualTo(sent.get(0));
        assertThat(sent.get(0).toString()).doesNotContain("made-up", "another", "W-", "d1/", "2026", "\"first\"", "second", "R-DAY", "R-AREAS", "highest");
        matchesTheContract(sent.get(0), "DayAdviceRequest");
    }

    @Test
    void badAdviceIsReplacedByTheEnginesOwn() throws Exception {
        yesterday();
        for (String bad : List.of("This looks like fraud.", "It happened 98765 times.", "Look at S1 in A1.", "Days as long as usual_high.", "", "x".repeat(400))) {
            db.sql("TRUNCATE day_advice_run CASCADE").update();
            advises("Title", bad);
            advice.prepare();
            JsonNode items = advice("cm").path("Advice");
            assertThat(items.findValuesAsText("source")).as(bad).isNotEmpty().containsOnly("STANDARD");
            assertThat(items.toString()).contains("Possible innocent reason");
        }
    }

    @Test
    void theMaskedLabelOfTheAreaNeverReachesTheSupervisor() {
        assertThat(new Advice("A1", List.of("S1"), "Long days in A1", "In area A1 and A10.", "Go to A1.").named())
                .isEqualTo(new Advice("A1", List.of("S1"), "Long days in this area", "In this area and A10.", "Go to this area."));
    }

    @Test
    void theAgentCannotHideSomethingStrong() throws Exception {
        yesterday();
        advises("Busy day", "Many records.", "A1");
        advice.prepare();
        List<String> sources = advice("cm").path("Advice").findValuesAsText("source");
        assertThat(sources).as("the engine covers the area the agent left out").contains("AI", "STANDARD");
    }

    @Test
    void aFewFlagsAreNotAdvisedOnWhenTheAgentSeesNothing() throws Exception {
        yesterday();
        db.sql("UPDATE usual_day SET usual = 999, usual_high = 999").update();
        db.sql("UPDATE flag SET day = ? WHERE id = (SELECT min(id) FROM flag)").param(BEFORE).update();
        advises("Busy day", "Many records.", "none");
        advice.prepare();
        assertThat(sent).hasSize(1);
        assertThat(advice("cm").path("Advice")).isEmpty();
    }

    @Test
    void whenTheAgentIsAwayTheEngineCounts() throws Exception {
        yesterday();
        when(agent.ask(any(), any(), any())).thenThrow(new InsightModel.Unavailable("The AI agent could not be reached (tried 4 times)", null));
        advice.prepare();
        JsonNode manager = advice("cm");
        assertThat(manager.path("Advice").findValuesAsText("source")).isNotEmpty().containsOnly("STANDARD");
        assertThat(manager.path("problem").asText()).contains("tried 4 times");
        assertThat(advice("s1").path("problem").isNull()).as("a supervisor sees no error").isTrue();
        verify(agent, times(1)).ask(any(), any(), any());
    }

    @Test
    void withoutAnEarlierCampaignAreasAreComparedWithEachOther() throws Exception {
        yesterday();
        db.sql("DELETE FROM usual_day WHERE tenant = 'made-up-state'").update();
        when(agent.isOn()).thenReturn(false);
        // The flags of that day are part of the advice as well.
        db.sql("UPDATE flag SET day = ? WHERE area_path LIKE 'd1/b1/%'").param(BEFORE).update();
        advice.prepare();
        JsonNode day = advice("cm");
        assertThat(day.path("comparedWith").asText()).isEqualTo("OTHER_AREAS");
        assertThat(day.path("Advice").toString()).contains("on the last working day").doesNotContain("d1/b2/");
        verify(agent, never()).ask(any(), any(), any());
    }

    @Test
    void theFirstDayHasNoAdviceAndAFailedReadIsTriedAgain() throws Exception {
        when(history.before(anyInt())).thenReturn(List.of(BEFORE));
        when(history.load(BEFORE)).thenThrow(new IllegalStateException("host")).thenReturn(List.of());
        org.assertj.core.api.Assertions.assertThatThrownBy(advice::prepare).isInstanceOf(IllegalStateException.class);
        assertThat(advice("s1").path("forDay").isNull()).isTrue();
        advice.prepare();
        JsonNode day = advice("s1");
        assertThat(day.path("forDay").asText()).isEqualTo("2026-01-15");
        assertThat(day.path("fromDay").isNull()).isTrue();
        assertThat(day.path("Advice")).isEmpty();
    }

    // ---- The contract with the agent ----

    /** Every object has the fields of openapi.yaml and no other, and every fixed word is one of its words. */
    private void matchesTheContract(JsonNode body, String schema) throws IOException {
        // The build on GitHub checks out the engine only, so there this part is left out. Run the tests locally after a change of the contract.
        if (!Files.exists(Path.of("../fieldwatch-agent/openapi.yaml"))) return;
        try (InputStream in = Files.newInputStream(Path.of("../fieldwatch-agent/openapi.yaml"))) {
            JsonNode schemas = mapper.valueToTree(new Yaml().<Object>load(in)).at("/components/schemas");
            matches(body, schemas.path(schema), schemas);
        }
    }

    private static void matches(JsonNode value, JsonNode schema, JsonNode schemas) {
        JsonNode real = schema.has("$ref") ? schemas.path(schema.path("$ref").asText().replaceAll(".*/", "")) : schema;
        if (value.isObject() && real.has("properties")) {
            real.path("required").forEach(r -> assertThat(value.has(r.asText())).as(r.asText()).isTrue());
            value.fields().forEachRemaining(f -> {
                assertThat(real.path("properties").has(f.getKey())).as("known field " + f.getKey()).isTrue();
                matches(f.getValue(), real.path("properties").path(f.getKey()), schemas);
            });
        } else if (value.isArray()) {
            value.forEach(v -> matches(v, real.path("items"), schemas));
        } else if (real.has("enum")) {
            assertThat(real.path("enum")).contains(value);
        }
    }
}
