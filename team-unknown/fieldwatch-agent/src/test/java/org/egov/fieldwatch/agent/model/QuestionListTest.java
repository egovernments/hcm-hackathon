package org.egov.fieldwatch.agent.model;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.StreamSupport;
import org.egov.fieldwatch.agent.web.models.Contract;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.core.io.ClassPathResource;

/**
 * The questions of questions.json, with the lookup that fits each: about flags, only for a number, and about things we know nothing of. Run them
 * against the real model after each change of question.md or of the model, with AGENT_CHECK_QUESTIONS=true. All questions are made up. Those
 * with held_back are not to be used for tuning the instructions, so they show whether a change helps new questions too.
 */
@SpringBootTest(properties = {"agent.tokens=one:made-up-token-of-the-first-tenant", "agent.model.own.url=${AGENT_MODEL_URL:http://localhost:1}"})
class QuestionListTest {
    private static final Logger log = LoggerFactory.getLogger(QuestionListTest.class);
    private static final List<Contract.RuleName> RULES = List.of(new Contract.RuleName("R-RATE-01", "Visits recorded faster than a person can make them"),
            new Contract.RuleName("R-SYNC-01", "Worker's records missing for a day or more"), new Contract.RuleName("R-HOURS-01", "Night visits"),
            new Contract.RuleName("R-STOCK-01", "More medicine given out than received"));
    /** Codes and titles as in the engine's figures/*.yaml. */
    private static final List<Contract.FigureName> FIGURES = List.of(
            new Contract.FigureName("visits", "Home visits recorded, whatever the result. Also how much work was done and how the campaign is going overall"),
            new Contract.FigureName("given", "Visits where medicine was given, so children reached or treated"),
            new Contract.FigureName("not_given", "Visits without medicine, for any reason"),
            new Contract.FigureName("refused", "Visits where the family refused"),
            new Contract.FigureName("absent", "Visits where the child was absent or not at home"),
            new Contract.FigureName("referred", "Visits where the child was referred to a health facility"),
            new Contract.FigureName("not_eligible", "Visits where the child was not eligible for the medicine"),
            new Contract.FigureName("stock_sent", "Units of stock sent from a store to field workers"),
            new Contract.FigureName("stock_returned", "Units of stock that field workers returned to a store"));
    private static final Set<String> OUR_OWN = Set.of("question", "earlier", "held_back", "show");
    /** Right answers out of 100 that a model needs. Every question outside our context must be refused. */
    private static final int ENOUGH = 90;

    @Autowired ChatModel model;
    @Autowired ObjectMapper json;

    private JsonNode questions() throws IOException {
        return json.readTree(new ClassPathResource("questions.json").getInputStream());
    }

    private static List<String> texts(JsonNode list) {
        return StreamSupport.stream(list.spliterator(), false).map(JsonNode::asText).toList();
    }

    @Test
    void theListNamesOnlyWhatTheContractHas() throws IOException {
        JsonNode lookup = json.valueToTree(new Contract.Lookup("",
                Contract.Show.FLAGS, List.of(), Contract.State.ANY, Contract.HowSerious.ANY, false, false, 0, 0, 0,
                Contract.Sort.USUAL, false, false, false));
        assertThat(questions()).hasSizeGreaterThanOrEqualTo(50).allSatisfy(q -> {
            assertThat(texts(q.path("show"))).isNotEmpty().allSatisfy(show -> assertThat(Contract.Show.valueOf(show)).isNotNull());
            q.fieldNames().forEachRemaining(name -> assertThat(OUR_OWN.contains(name) || lookup.has(name)).as(name).isTrue());
        });
    }

    @Test
    @EnabledIfEnvironmentVariable(named = "AGENT_CHECK_QUESTIONS", matches = "true")
    void theModelChoosesTheRightLookup() throws IOException {
        String instructions = new ClassPathResource("instructions/question.md").getContentAsString(StandardCharsets.UTF_8);
        List<String> wrong = new ArrayList<>(), answeredOutside = new ArrayList<>();
        int all = 0;
        for (JsonNode q : questions()) {
            String data = json.writeValueAsString(new Contract.QuestionRequest(q.path("question").asText(), texts(q.path("earlier")), RULES, FIGURES));
            JsonNode got = json.valueToTree(model.ask(Contract.Lookup.class, instructions, data).value());
            List<String> shows = texts(q.path("show"));
            List<String> misses = new ArrayList<>();
            if (!shows.contains(got.path("show").asText())) misses.add("show " + got.path("show").asText() + " and not " + shows);
            for (Map.Entry<String, JsonNode> field : q.properties()) {
                if (!OUR_OWN.contains(field.getKey()) && !field.getValue().equals(got.path(field.getKey()))) {
                    misses.add(field.getKey() + " " + got.path(field.getKey()) + " and not " + field.getValue());
                }
            }
            all++;
            if (misses.isEmpty()) continue;
            wrong.add((q.path("held_back").asBoolean() ? "[held back] " : "") + q.path("question").asText() + ": " + String.join(", ", misses));
            boolean refused = Set.of("NOTHING", "OUTSIDE").contains(got.path("show").asText());
            if (!refused && shows.stream().allMatch(Set.of("NOTHING", "OUTSIDE")::contains)) answeredOutside.add(q.path("question").asText());
        }
        log.info("{} of {} questions right. Wrong:\n{}", all - wrong.size(), all, String.join("\n", wrong));
        assertThat(answeredOutside).as("answered although it is outside our context").isEmpty();
        assertThat((all - wrong.size()) * 100 / all).as("right answers in 100").isGreaterThanOrEqualTo(ENOUGH);
    }
}
