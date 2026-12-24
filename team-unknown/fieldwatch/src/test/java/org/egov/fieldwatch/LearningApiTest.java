package org.egov.fieldwatch;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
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
import java.util.Map;
import java.util.Set;
import org.egov.fieldwatch.api.RuleService;
import org.egov.fieldwatch.checks.Rule;
import org.egov.fieldwatch.checks.RuleVersion;
import org.egov.fieldwatch.checks.RuleVersion.Status;
import org.egov.fieldwatch.store.RuleStore;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.stream.Stream;
import org.egov.fieldwatch.ai.InsightModel;
import org.egov.fieldwatch.ai.LearningModel;
import org.egov.fieldwatch.ai.LearningModel.Pick;
import org.egov.fieldwatch.ai.RuleLearning;
import org.egov.fieldwatch.ai.RuleSuggestions;
import org.egov.fieldwatch.auth.Viewer;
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
    @Autowired RuleService rules;
    @MockBean LearningModel model;
    @MockBean CampaignHistory history;
    final ObjectMapper mapper = new ObjectMapper();
    final List<String> sent = new ArrayList<>();

    @BeforeEach
    void campaign() {
        db.sql("TRUNCATE outbox, flag_event, flag, assignment, rule_suggestion, rule_learning_run, rule_memory, usual_day").update();
        startingRules();
        db.sql("INSERT INTO assignment VALUES ('cm','d1/',3,'cm@example.org'), ('d','d1/',2,'d@example.org')").update();
        MadeUpCampaign.run(app, DAY, "first", 1);
        MadeUpCampaign.decide(db, "first");
        reset(model, history);
        sent.clear();
    }

    /**
     * Each test starts with the rules of the file. A version cannot be deleted, so the table is emptied. Working hours are longer here,
     * or the rule about them would find the same workers as a suggestion about long days, which is then left out.
     */
    void startingRules() {
        db.sql("TRUNCATE rule_version CASCADE").update();
        app.getBean(RuleStore.class).seed(book.rules().stream().map(r -> !r.id().equals("R-HOURS-01") ? r
                : r.toBuilder().params(Map.of("start_hour", 5, "end_hour", 22)).build()).toList());
    }

    ResultActions as(String user, String call, String rest) throws Exception {
        return DigitCalls.call(mvc, user, "", "/suggestion/v1/" + call, rest);
    }

    ResultActions decide(String user, long id, String more, String workflow) throws Exception {
        return as(user, "_update", "'Suggestion':{'id':" + id + more + "},'workflow':{" + workflow + "}");
    }

    JsonNode learning() throws Exception {
        return DigitCalls.body(as("cm", "_search", "").andExpect(status().isOk()));
    }

    /** Starts an analysis and asks until it is done, as the dashboard does. */
    JsonNode learn() throws Exception {
        as("cm", "_create", "").andExpect(status().isAccepted());
        for (int i = 0; i < 200; i++) {
            JsonNode learning = learning();
            if (!learning.path("lastRun").path("status").asText().equals("RUNNING")) return learning;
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
        learning.path("Suggestions").forEach(s -> titles.add(s.path("title").asText()));
        return titles;
    }

    static JsonNode suggestion(JsonNode learning, String title) {
        for (JsonNode s : learning.path("Suggestions")) {
            if (s.path("title").asText().equals(title)) return s;
        }
        throw new AssertionError("no suggestion " + title + " in " + titles(learning));
    }

    @Test
    void withoutAModelTheEngineSuggestsByCounting() throws Exception {
        JsonNode learning = learn();
        assertThat(titles(learning)).containsExactlyInAnyOrder(EVEN, LONG, RATE);
        assertThat(learning.path("aiOn").asBoolean()).isFalse();
        assertThat(learning.path("lastRun").path("status").asText()).isEqualTo("DONE");
        assertThat(learning.path("lastRun").path("brief").isNull()).isTrue();
        assertThat(learning.path("lastRun").path("source").asText()).isEqualTo("STANDARD");
        verify(model, never()).pick(any());
        JsonNode rate = suggestion(learning, RATE);
        assertThat(rate.path("kind").asText()).isEqualTo("CHANGE_LIMIT");
        assertThat(rate.path("limitNow").asInt()).isEqualTo(20);
        JsonNode best = rate.path("options").path(rate.path("options").size() - 1);
        assertThat(best.path("falseAlarmsAvoided").asInt()).isEqualTo(6);
        assertThat(best.path("confirmedKept").asInt()).isEqualTo(3);
    }

    /** Deliveries in the same minute are what R-RATE-01 already finds. */
    @Test
    void aRuleThatFindsTheSameWorkersIsLeftOut() throws Exception {
        JsonNode duplicates = learn().path("lastRun").path("duplicates");
        assertThat(duplicates).anySatisfy(d -> {
            assertThat(d.path("rule").asText()).isEqualTo("Many deliveries in the same minute");
            assertThat(d.path("coveredBy").asText()).isEqualTo(RATE);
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
        assertThat(suggestion(learning, EVEN).path("severity").asText()).isEqualTo("low");
        assertThat(sent).hasSize(1);
        assertThat(sent.get(0)).doesNotContain("made-up", "W-", "d1/", "2026", "campaign", "highest", "s1").contains("under 5");
        assertThat(learning.path("lastRun").path("brief").asText()).as("the manager can read exactly what was sent").isEqualTo(sent.get(0));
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
        assertThat(learning.path("Suggestions").toString()).doesNotContain("12345", "\"AI\"");
    }

    @Test
    void whenTheModelIsAwayTheEngineCounts() throws Exception {
        when(model.isOn()).thenReturn(true);
        when(model.pick(any())).thenThrow(new InsightModel.Unavailable("The AI agent could not be reached", null));
        JsonNode learning = learn();
        assertThat(titles(learning)).hasSize(3);
        assertThat(learning.path("lastRun").path("problem").asText()).startsWith("The AI agent could not be reached");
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
        as("cm", "_create", "").andExpect(status().isAccepted()).andExpect(jsonPath("$.lastRun.status").value("RUNNING"));
        try {
            assertThat(asked.await(20, TimeUnit.SECONDS)).isTrue();
            as("cm", "_create", "").andExpect(status().isServiceUnavailable()).andExpect(jsonPath("$.Errors[0].code").value("BUSY"));
            DigitCalls.call(mvc, "cm", "", "/flag/summary/v1/_search", "").andExpect(status().isOk()); // the rest of the engine goes on
        } finally {
            answer.countDown();
        }
        for (int i = 0; i < 200 && learning().path("lastRun").path("status").asText().equals("RUNNING"); i++) Thread.sleep(50);
        assertThat(learning().path("lastRun").path("status").asText()).isEqualTo("DONE");
    }

    @Test
    void anUnexpectedErrorIsShownAndChangesNothing() throws Exception {
        int before = learn().path("Suggestions").size();
        when(model.isOn()).thenReturn(true);
        when(model.pick(any())).thenThrow(new IllegalArgumentException("secret detail"));
        JsonNode learning = learn();
        assertThat(learning.path("lastRun").path("status").asText()).isEqualTo("FAILED");
        assertThat(learning.path("lastRun").path("problem").asText()).isNotBlank().doesNotContain("secret");
        assertThat(learning.path("Suggestions")).hasSize(before);
    }

    @Test
    void itLearnsFromEveryDayOfTheCampaign() throws Exception {
        List<LocalDate> earlier = List.of(DAY.minusDays(1), DAY.minusDays(2), DAY.minusDays(3));
        when(history.before(anyInt())).thenReturn(earlier);
        when(history.load(earlier.get(0))).thenReturn(MadeUpCampaign.deliveries(earlier.get(0), 2));
        when(history.load(earlier.get(1))).thenReturn(List.of()); // a rest day
        when(history.load(earlier.get(2))).thenReturn(MadeUpCampaign.deliveries(earlier.get(2), 3));
        JsonNode learning = learn();
        assertThat(learning.path("lastRun").path("days").asInt()).isEqualTo(3);
        assertThat(learning.path("lastRun").path("workerDays").asInt()).isEqualTo(300);
        assertThat(suggestion(learning, EVEN).path("options").path(0).path("wouldFlag").asInt()).as("2 workers on 3 days").isEqualTo(6);
        // On the earlier days no flag was ever raised, but the rule of today would have found the same workers.
        assertThat(learning.path("lastRun").path("duplicates").toString()).contains("Many deliveries in the same minute");
    }

    @Test
    void aDayThatCannotBeReadIsNotHidden() throws Exception {
        when(history.before(anyInt())).thenReturn(List.of(DAY.minusDays(1), DAY.minusDays(2)));
        when(history.load(any())).thenThrow(new IllegalStateException("host and password"));
        JsonNode run = learn().path("lastRun");
        assertThat(run.path("status").asText()).isEqualTo("DONE");
        assertThat(run.path("days").asInt()).isEqualTo(1);
        assertThat(run.path("problem").asText()).contains("Not every campaign day could be read").doesNotContain("password");
    }

    @Test
    void campaignsShareDecisionsAndNothingElse() throws Exception {
        JsonNode learning = learn();
        decide("cm", suggestion(learning, EVEN).path("id").asLong(), "", "'action':'REJECT','comments':'a private note'").andExpect(status().isAccepted());
        assertThat(learning().path("Memory")).as("its own decisions are not shown as memory").isEmpty();
        String shared = db.sql("SELECT row_to_json(m)::text FROM rule_memory m").query(String.class).single();
        assertThat(shared).contains("R-EVEN-01").doesNotContain("private note", "\"cm\"", "wouldFlag");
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
        for (String call : List.of("_search", "_create", "_update")) as("d", call, "").andExpect(status().isForbidden());
        decide("cm", id, "", "'action':'REJECT'").andExpect(status().isBadRequest()).andExpect(jsonPath("$.Errors[0].params[0]").value("workflow.comments"));
        decide("cm", id, ",'limit':7777", "'action':'ACCEPT'").andExpect(status().isBadRequest()).andExpect(jsonPath("$.Errors[0].params[0]").value("Suggestion.limit"));
        as("cm", "_update", "'Suggestion':{},'workflow':{'action':'ACCEPT'}").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.Errors[0].params[0]").value("Suggestion.id"));
        decide("cm", id, "", "'action':'REJECT','comments':'Paper entry is normal here'").andExpect(status().isAccepted())
                .andExpect(jsonPath("$.Suggestion.status").value("REJECTED")).andExpect(jsonPath("$.Suggestion.decidedBy").value("cm"));
        decide("cm", id, "", "'action':'ACCEPT'").andExpect(status().isBadRequest()).andExpect(jsonPath("$.Errors[0].code").value("MISMATCHED_ROW_VERSION"));
        decide("cm", 99999, "", "'action':'ACCEPT'").andExpect(status().isBadRequest()).andExpect(jsonPath("$.Errors[0].code").value("NON_EXISTENT_ENTITY"));
        // Learning again does not bring a decided rule back.
        JsonNode again = learn();
        assertThat(titles(again)).containsOnlyOnce(EVEN).containsOnlyOnce(LONG).containsOnlyOnce(RATE);
        assertThat(suggestion(again, EVEN).path("status").asText()).isEqualTo("REJECTED");
    }

    @Test
    void anAcceptedRuleIsADraftOfThisCampaignAndIsOfferedToTheNextOfTheSameKind() throws Exception {
        JsonNode learning = learn();
        for (String title : List.of(EVEN, RATE)) decide("cm", suggestion(learning, title).path("id").asLong(), "", "'action':'ACCEPT'").andExpect(status().isAccepted());
        int before = version("R-RATE-01");
        List<RuleVersion> drafts = rules.search(Set.of(), Set.of(Status.DRAFT), false);
        assertThat(drafts).extracting(d -> d.rule().id()).containsExactlyInAnyOrder("R-EVEN-01", "R-RATE-01");
        assertThat(drafts).allSatisfy(d -> {
            assertThat(d.proposedBy()).isEqualTo(RuleVersion.ProposedBy.AI);
            assertThat(d.createdBy()).isEqualTo("cm");
        });
        try (ConfigurableApplicationContext same = engine("first")) {
            assertThat(same.getBean(RuleBook.class).enabled()).as("a draft until a person switches it on").noneMatch(r -> r.id().equals("R-EVEN-01"));
            assertThat(version("R-RATE-01")).isEqualTo(before);
        }
        try (ConfigurableApplicationContext next = engine("second")) {
            // The default rules, and nothing of the first campaign's drafts.
            assertThat(next.getBean(RuleBook.class).enabled()).extracting(Rule::id).doesNotContain("R-EVEN-01").doesNotHaveDuplicates();
            assertThat(next.getBean(RuleService.class).search(Set.of(), Set.of(Status.DRAFT), false)).isEmpty();
            RuleLearning there = next.getBean(RuleLearning.class);
            there.offerEarlier();
            there.offerEarlier(); // offered once
            List<RuleSuggestions.Suggestion> offered = there.suggestions();
            assertThat(offered).extracting(RuleSuggestions.Suggestion::ruleId).containsExactlyInAnyOrder("R-EVEN-01", "R-RATE-01");
            assertThat(offered).allSatisfy(o -> {
                assertThat(o.source()).isEqualTo("EARLIER");
                assertThat(o.learnedFrom()).isEqualTo("first");
                assertThat(o.status()).isEqualTo("PENDING");
                assertThat(o.reason()).contains("campaign first", "Nothing changes here until you accept it");
            });
            RuleSuggestions.Suggestion rate = offered.stream().filter(o -> o.ruleId().equals("R-RATE-01")).findFirst().orElseThrow();
            assertThat(rate.evidence()).as("the counts it was learned from").isNotNull();
            assertThat(there.decide(rate, true, rate.limitValue(), List.of(), new Viewer("cm", List.of(new Viewer.Area("d1/", 3))), "Fits here")).isTrue();
            RuleService service = next.getBean(RuleService.class);
            RuleVersion draft = service.search(Set.of("R-RATE-01"), Set.of(Status.DRAFT), false).get(0);
            service.decide("R-RATE-01", draft.rule().version(), RuleService.Decision.ACTIVATE, "Agreed", "cm");
            List<Finding> found = MadeUpCampaign.run(next, DAY, "second", 2);
            assertThat(found).noneMatch(f -> f.rule().id().equals("R-EVEN-01"));
            // The higher limit: the small bursts of workers 1 to 6 are no longer flagged, the big ones are.
            assertThat(found.stream().filter(f -> f.rule().id().equals("R-RATE-01")).toList()).hasSize(3)
                    .allSatisfy(f -> assertThat(f.rule().version()).isEqualTo(draft.rule().version()));
        }
        assertThat(version("R-RATE-01")).as("the first campaign keeps its own rules").isEqualTo(before);
        try (ConfigurableApplicationContext other = engine("third", "--fieldwatch.campaign-type=AZT")) {
            RuleLearning there = other.getBean(RuleLearning.class);
            there.offerEarlier();
            assertThat(there.suggestions()).as("learned in a campaign of another kind").isEmpty();
        }
    }

    @Test
    void aChangedLimitComesWithItsEvidenceAndAnAreaNeedsEnoughAnswers() throws Exception {
        JsonNode rate = suggestion(learn(), RATE);
        JsonNode evidence = rate.path("evidence");
        assertThat(evidence.path("dismissed").asInt()).isPositive();
        assertThat(evidence.path("supervisors").asInt()).isPositive();
        assertThat(evidence.path("areas").size()).isPositive();
        assertThat(rate.path("metric").asText()).isEqualTo("deliveries_in_window");
        assertThat(rate.path("options")).allSatisfy(o -> assertThat(o.path("allAreas").asBoolean()).isTrue());
        long id = rate.path("id").asLong();
        decide("cm", id, ",'inAreas':['d9/']", "'action':'ACCEPT'").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.Errors[0].code").value("BAD_AREA"));
        String few = evidence.path("areas").get(0).path("area").asText();
        decide("cm", id, ",'inAreas':['" + few + "']", "'action':'ACCEPT'").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.Errors[0].message").value(few + " has too few answers, or too few supervisors, for a limit of its own."));
        assertThat(suggestion(learning(), RATE).path("status").asText()).isEqualTo("PENDING");
        decide("cm", id, "", "'action':'ACCEPT'").andExpect(status().isAccepted());
        assertThat(suggestion(learning(), RATE).path("inAreas").size()).as("every area").isZero();
    }

    @Test
    void aDraftThatAPersonRejectedLaterStaysOff() throws Exception {
        decide("cm", suggestion(learn(), EVEN).path("id").asLong(), "", "'action':'ACCEPT'").andExpect(status().isAccepted());
        int draft = rules.search(Set.of("R-EVEN-01"), Set.of(Status.DRAFT), false).get(0).rule().version();
        rules.decide("R-EVEN-01", draft, RuleService.Decision.REJECT, "Changed our mind", "cm");
        try (ConfigurableApplicationContext next = engine("second")) {
            assertThat(next.getBean(RuleBook.class).enabled()).noneMatch(r -> r.id().equals("R-EVEN-01"));
        }
    }

    @Test
    void aSuggestionForAnOlderVersionOfTheRuleIsRefused() throws Exception {
        long id = suggestion(learn(), RATE).path("id").asLong();
        Rule now = book.enabled().stream().filter(r -> r.id().equals("R-RATE-01")).findFirst().orElseThrow();
        RuleVersion other = rules.draft(now, now.version(), "Changed by hand", "cm", RuleVersion.ProposedBy.PERSON);
        rules.decide("R-RATE-01", other.rule().version(), RuleService.Decision.ACTIVATE, "Agreed", "cm");
        decide("cm", id, "", "'action':'ACCEPT'").andExpect(status().isBadRequest()).andExpect(jsonPath("$.Errors[0].code").value("MISMATCHED_ROW_VERSION"));
        assertThat(suggestion(learning(), RATE).path("status").asText()).as("nothing was saved").isEqualTo("PENDING");
    }

    private int version(String id) {
        return book.enabled().stream().filter(r -> r.id().equals(id)).findFirst().orElseThrow().version();
    }

    private static ConfigurableApplicationContext engine(String campaign, String... more) {
        return SpringApplication.run(FieldWatchApplication.class, Stream.concat(Stream.of("--server.port=0",
                "--spring.datasource.url=" + postgres.getJdbcUrl("postgres", "postgres"),
                "--spring.datasource.username=postgres", "--fieldwatch.database-url=", "--spring.kafka.bootstrap-servers=", "--fieldwatch.campaign=" + campaign,
                "--fieldwatch.day=" + DAY, "--fieldwatch.demo.enabled=false", "--fieldwatch.agent.url="),
                Stream.of(more)).toArray(String[]::new));
    }
}
