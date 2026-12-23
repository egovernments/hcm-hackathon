package org.egov.fieldwatch;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.stream.Stream;
import org.egov.fieldwatch.ai.InsightModel;
import org.egov.fieldwatch.ai.LearningModel;
import org.egov.fieldwatch.ai.LearningModel.Pick;
import org.egov.fieldwatch.ai.RuleLearning;
import org.egov.fieldwatch.checks.Finding;
import org.egov.fieldwatch.checks.RuleBook;
import org.egov.fieldwatch.engine.CampaignHistory;
import org.egov.fieldwatch.engine.MadeUpCampaign;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.ApplicationContext;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

/** From one made-up campaign to the rules of the next one. */
@SpringBootTest(properties = {"fieldwatch.campaign=first", "fieldwatch.day=2026-01-15"})
@AutoConfigureMockMvc
class LearningApiTest {
    private static final LocalDate DAY = LocalDate.parse("2026-01-15");
    private static final String EVEN = "Records made at very even intervals", LONG = "Very long working day", RATE = "Visits recorded faster than a person can make them";
    private static EmbeddedPostgres postgres;

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) throws IOException {
        postgres = EmbeddedPostgres.start();
        registry.add("spring.datasource.url", () -> postgres.getJdbcUrl("postgres", "postgres"));
        registry.add("fieldwatch.auth.users", () -> "cm:" + TestUsers.hash() + ",d:" + TestUsers.hash());
    }

    @Autowired MockMvc mvc;
    @Autowired JdbcClient db;
    @Autowired ApplicationContext app;
    @Autowired RuleBook book;
    @MockBean LearningModel model;
    @MockBean CampaignHistory history;
    final ObjectMapper mapper = new ObjectMapper();
    final List<String> sent = new ArrayList<>();

    @BeforeEach
    void campaign() {
        db.sql("TRUNCATE outbox, flag_event, flag, assignment, rule_suggestion, rule_learning_run, rule_memory, usual_day").update();
        db.sql("INSERT INTO assignment VALUES ('cm','d1/',3,'cm@example.org'), ('d','d1/',2,'d@example.org')").update();
        MadeUpCampaign.run(app, DAY, "first", 1);
        MadeUpCampaign.decide(db, "first");
        reset(model, history);
        sent.clear();
    }

    ResultActions as(String user, MockHttpServletRequestBuilder call, String body) throws Exception {
        return mvc.perform(call.header("Authorization", "Bearer " + TestUsers.signIn(mvc, user)).contentType("application/json").content(body));
    }

    JsonNode learning() throws Exception {
        return mapper.readTree(as("cm", get("/api/learning"), "").andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
    }

    /** Starts an analysis and asks until it is done, as the dashboard does. */
    JsonNode learn() throws Exception {
        as("cm", post("/api/learning/run"), "").andExpect(status().isAccepted());
        for (int i = 0; i < 200; i++) {
            JsonNode learning = learning();
            if (!learning.path("last_run").path("status").asText().equals("RUNNING")) return learning;
            Thread.sleep(50);
        }
        throw new AssertionError("the analysis did not finish");
    }

    /** The made-up model answers with the first limit of each option it is asked to pick. */
    void modelPicks(String reason, String... titles) {
        reset(model);
        when(model.isOn()).thenReturn(true);
        when(model.pick(any())).thenAnswer(call -> {
            sent.add(call.getArgument(0));
            List<Pick> picks = new ArrayList<>();
            for (JsonNode o : mapper.readTree(sent.get(0)).path("options")) {
                if (Arrays.asList(titles).contains(o.path("title").asText())) {
                    picks.add(new Pick(o.path("ref").asText(), o.path("limits").path(0).path("limit").asInt(), "low", reason));
                }
            }
            picks.addAll(List.copyOf(picks)); // a model may repeat itself
            return new LearningModel.Picks(picks);
        });
    }

    static List<String> titles(JsonNode learning) {
        List<String> titles = new ArrayList<>();
        learning.path("suggestions").forEach(s -> titles.add(s.path("rule").path("title").asText()));
        return titles;
    }

    static JsonNode suggestion(JsonNode learning, String title) {
        for (JsonNode s : learning.path("suggestions")) {
            if (s.path("rule").path("title").asText().equals(title)) return s;
        }
        throw new AssertionError("no suggestion " + title + " in " + titles(learning));
    }

    @Test
    void withoutAModelTheEngineSuggestsByCounting() throws Exception {
        JsonNode learning = learn();
        assertThat(titles(learning)).containsExactlyInAnyOrder(EVEN, LONG, RATE);
        assertThat(learning.path("agent").asBoolean()).isFalse();
        assertThat(learning.path("last_run").path("status").asText()).isEqualTo("DONE");
        assertThat(learning.path("last_run").path("brief").isNull()).isTrue();
        assertThat(learning.path("last_run").path("source").asText()).isEqualTo("STANDARD");
        verify(model, never()).pick(any());
        JsonNode rate = suggestion(learning, RATE);
        assertThat(rate.path("kind").asText()).isEqualTo("CHANGE_LIMIT");
        assertThat(rate.path("limit_now").asInt()).isEqualTo(20);
        JsonNode best = rate.path("options").path(rate.path("options").size() - 1);
        assertThat(best.path("false_alarms_avoided").asInt()).isEqualTo(6);
        assertThat(best.path("confirmed_kept").asInt()).isEqualTo(3);
    }

    /** Deliveries in the same minute are what R-RATE-01 already finds. */
    @Test
    void aRuleThatFindsTheSameWorkersIsLeftOut() throws Exception {
        JsonNode duplicates = learn().path("last_run").path("duplicates");
        assertThat(duplicates).anySatisfy(d -> {
            assertThat(d.path("rule").asText()).isEqualTo("Many deliveries in the same minute");
            assertThat(d.path("covered_by").asText()).isEqualTo(RATE);
        });
    }

    @Test
    void theModelGetsTotalsOnlyAndItsRepeatsAreDropped() throws Exception {
        modelPicks("Some workers stood out.", EVEN);
        JsonNode learning = learn();
        assertThat(titles(learning)).as("its pick first, and what it left out is not hidden").startsWith(EVEN).containsExactlyInAnyOrder(EVEN, LONG, RATE);
        assertThat(suggestion(learning, EVEN).path("source").asText()).isEqualTo("AI");
        assertThat(suggestion(learning, LONG).path("source").asText()).isEqualTo("STANDARD");
        assertThat(suggestion(learning, EVEN).path("reason").asText()).isEqualTo("Some workers stood out.");
        assertThat(suggestion(learning, EVEN).path("rule").path("severity").asText()).isEqualTo("low");
        assertThat(sent).hasSize(1);
        assertThat(sent.get(0)).doesNotContain("made-up", "W-", "d1/", "2026", "campaign", "highest", "s1").contains("under 5");
        assertThat(learning.path("last_run").path("brief").asText()).as("the manager can read exactly what was sent").isEqualTo(sent.get(0));
    }

    @Test
    void anUnfairOrInventedReasonIsReplaced() throws Exception {
        for (String bad : List.of("This is fraud.", "This helps without missing risks.", "It happened 98765 times.", "")) {
            modelPicks(bad, EVEN);
            assertThat(suggestion(learn(), EVEN).path("reason").asText()).as(bad).startsWith("The usual value was");
            sent.clear();
        }
    }

    @Test
    void aLimitThatWasNotCheckedIsNotUsed() throws Exception {
        when(model.isOn()).thenReturn(true);
        when(model.pick(any())).thenReturn(new LearningModel.Picks(List.of(new Pick("C1", 12345, "high", "x"), new Pick("C99", 1, "high", "x"))));
        JsonNode learning = learn();
        assertThat(titles(learning)).hasSize(3);
        assertThat(learning.path("suggestions").toString()).doesNotContain("12345", "\"AI\"");
    }

    @Test
    void whenTheModelIsAwayTheEngineCounts() throws Exception {
        when(model.isOn()).thenReturn(true);
        when(model.pick(any())).thenThrow(new InsightModel.Unavailable("The AI agent could not be reached", null));
        JsonNode learning = learn();
        assertThat(titles(learning)).hasSize(3);
        assertThat(learning.path("last_run").path("problem").asText()).startsWith("The AI agent could not be reached");
    }

    @Test
    void theAnalysisRunsInTheBackgroundAndOnlyOnce() throws Exception {
        CountDownLatch asked = new CountDownLatch(1);
        CountDownLatch answer = new CountDownLatch(1);
        when(model.isOn()).thenReturn(true);
        when(model.pick(any())).thenAnswer(call -> {
            asked.countDown();
            answer.await(20, TimeUnit.SECONDS);
            return new LearningModel.Picks(List.of());
        });
        as("cm", post("/api/learning/run"), "").andExpect(status().isAccepted()).andExpect(jsonPath("$.last_run.status").value("RUNNING"));
        try {
            assertThat(asked.await(20, TimeUnit.SECONDS)).isTrue();
            as("cm", post("/api/learning/run"), "").andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("BUSY"));
            as("cm", get("/api/flags"), "").andExpect(status().isOk()); // the rest of the engine goes on
        } finally {
            answer.countDown();
        }
        for (int i = 0; i < 200 && learning().path("last_run").path("status").asText().equals("RUNNING"); i++) Thread.sleep(50);
        assertThat(learning().path("last_run").path("status").asText()).isEqualTo("DONE");
    }

    @Test
    void anUnexpectedErrorIsShownAndChangesNothing() throws Exception {
        int before = learn().path("suggestions").size();
        when(model.isOn()).thenReturn(true);
        when(model.pick(any())).thenThrow(new IllegalArgumentException("secret detail"));
        JsonNode learning = learn();
        assertThat(learning.path("last_run").path("status").asText()).isEqualTo("FAILED");
        assertThat(learning.path("last_run").path("problem").asText()).isNotBlank().doesNotContain("secret");
        assertThat(learning.path("suggestions")).hasSize(before);
    }

    @Test
    void itLearnsFromEveryDayOfTheCampaign() throws Exception {
        List<LocalDate> earlier = List.of(DAY.minusDays(1), DAY.minusDays(2), DAY.minusDays(3));
        when(history.before(anyInt())).thenReturn(earlier);
        when(history.load(earlier.get(0))).thenReturn(MadeUpCampaign.deliveries(earlier.get(0), 2));
        when(history.load(earlier.get(1))).thenReturn(List.of()); // a rest day
        when(history.load(earlier.get(2))).thenReturn(MadeUpCampaign.deliveries(earlier.get(2), 3));
        JsonNode learning = learn();
        assertThat(learning.path("last_run").path("days").asInt()).isEqualTo(3);
        assertThat(learning.path("last_run").path("worker_days").asInt()).isEqualTo(300);
        assertThat(suggestion(learning, EVEN).path("options").path(0).path("would_flag").asInt()).as("2 workers on 3 days").isEqualTo(6);
        // On the earlier days no flag was ever raised, but the rule of today would have found the same workers.
        assertThat(learning.path("last_run").path("duplicates").toString()).contains("Many deliveries in the same minute");
    }

    @Test
    void aDayThatCannotBeReadIsNotHidden() throws Exception {
        when(history.before(anyInt())).thenReturn(List.of(DAY.minusDays(1), DAY.minusDays(2)));
        when(history.load(any())).thenThrow(new IllegalStateException("host and password"));
        JsonNode run = learn().path("last_run");
        assertThat(run.path("status").asText()).isEqualTo("DONE");
        assertThat(run.path("days").asInt()).isEqualTo(1);
        assertThat(run.path("problem").asText()).contains("Not every campaign day could be read").doesNotContain("password");
    }

    @Test
    void campaignsShareDecisionsAndNothingElse() throws Exception {
        JsonNode learning = learn();
        as("cm", post("/api/learning/" + suggestion(learning, EVEN).path("id").asLong() + "/decision"),
                "{\"decision\":\"REJECT\",\"note\":\"a private note\"}").andExpect(status().isOk());
        assertThat(learning().path("memory")).as("its own decisions are not shown as memory").isEmpty();
        String shared = db.sql("SELECT row_to_json(m)::text FROM rule_memory m").query(String.class).single();
        assertThat(shared).contains("L-SPACE-01").doesNotContain("private note", "\"cm\"", "would_flag");
        try (ConfigurableApplicationContext next = engine("second")) {
            assertThat(next.getBean(RuleLearning.class).suggestions()).isEmpty();
            assertThat(next.getBean(RuleLearning.class).lastRun()).isEmpty();
            assertThat(next.getBean(RuleLearning.class).memory()).singleElement().satisfies(m -> {
                assertThat(m.accepted()).isFalse();
                assertThat(m.learnedFrom()).isEqualTo("first");
            });
        }
        try (ConfigurableApplicationContext other = engine("second", "--fieldwatch.tenant=other")) {
            assertThat(other.getBean(RuleLearning.class).memory()).as("another state").isEmpty();
        }
    }

    @Test
    void onlyACampaignManagerDecidesAndOnlyOnce() throws Exception {
        long id = suggestion(learn(), EVEN).path("id").asLong();
        String decide = "/api/learning/" + id + "/decision";
        as("d", get("/api/learning"), "").andExpect(status().isForbidden());
        as("d", post("/api/learning/run"), "").andExpect(status().isForbidden());
        as("d", post(decide), "{\"decision\":\"ACCEPT\"}").andExpect(status().isForbidden());
        as("cm", post(decide), "{\"decision\":\"REJECT\"}").andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.fields[0]").value("note"));
        as("cm", post(decide), "{\"decision\":\"ACCEPT\",\"limit\":7777}").andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.fields[0]").value("limit"));
        as("cm", post(decide), "{\"decision\":\"REJECT\",\"note\":\"Paper entry is normal here\"}").andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("REJECTED")).andExpect(jsonPath("$.decided_by").value("cm"));
        as("cm", post(decide), "{\"decision\":\"ACCEPT\"}").andExpect(status().isConflict());
        as("cm", post("/api/learning/99999/decision"), "{\"decision\":\"ACCEPT\"}").andExpect(status().isNotFound());
        // Learning again does not bring a decided rule back.
        JsonNode again = learn();
        assertThat(titles(again)).containsOnlyOnce(EVEN).containsOnlyOnce(LONG).containsOnlyOnce(RATE);
        assertThat(suggestion(again, EVEN).path("status").asText()).isEqualTo("REJECTED");
    }

    @Test
    void acceptedRulesRunInTheNextCampaignAndNotInThisOne() throws Exception {
        JsonNode learning = learn();
        for (String title : List.of(EVEN, RATE)) {
            as("cm", post("/api/learning/" + suggestion(learning, title).path("id").asLong() + "/decision"), "{\"decision\":\"ACCEPT\"}").andExpect(status().isOk());
        }
        int fileVersion = book.rules().stream().filter(r -> r.id().equals("R-RATE-01")).findFirst().orElseThrow().version();
        assertThat(book.rules()).noneMatch(r -> r.id().startsWith("L-") || r.version() >= 100);
        try (ConfigurableApplicationContext same = engine("first"); ConfigurableApplicationContext next = engine("second")) {
            assertThat(same.getBean(RuleBook.class).rules()).noneMatch(r -> r.id().startsWith("L-") || r.version() >= 100);
            RuleBook updated = next.getBean(RuleBook.class);
            assertThat(updated.rules()).extracting(r -> r.id()).contains("L-SPACE-01").doesNotContain("L-SPAN-01").doesNotHaveDuplicates();
            List<Finding> found = MadeUpCampaign.run(next, DAY, "second", 2);
            assertThat(found.stream().filter(f -> f.rule().id().equals("L-SPACE-01")).map(Finding::workerRef))
                    .containsExactlyInAnyOrder("W-made-up-11", "W-made-up-12");
            // The higher limit: the small bursts of workers 1 to 6 are no longer flagged, the big ones are.
            assertThat(found.stream().filter(f -> f.rule().id().equals("R-RATE-01")).toList()).hasSize(3)
                    .allSatisfy(f -> assertThat(f.rule().version()).isEqualTo(fileVersion * 100 + 1));
        }
        assertThat(db.sql("SELECT count(*) FROM flag WHERE campaign = 'second' AND rule_id = 'L-SPACE-01'").query(Long.class).single()).isEqualTo(2);
    }

    private static ConfigurableApplicationContext engine(String campaign, String... more) {
        return SpringApplication.run(FieldWatchApplication.class, Stream.concat(Stream.of("--server.port=0",
                "--spring.datasource.url=" + postgres.getJdbcUrl("postgres", "postgres"),
                "--spring.datasource.username=postgres", "--fieldwatch.database-url=", "--spring.kafka.bootstrap-servers=", "--fieldwatch.campaign=" + campaign,
                "--fieldwatch.day=" + DAY, "--fieldwatch.demo.enabled=false", "--fieldwatch.agent.url="),
                Stream.of(more)).toArray(String[]::new));
    }
}
