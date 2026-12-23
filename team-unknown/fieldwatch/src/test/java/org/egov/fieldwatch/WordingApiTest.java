package org.egov.fieldwatch;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import org.egov.fieldwatch.ai.FlagExplainer;
import org.egov.fieldwatch.ai.InsightModel;
import org.egov.fieldwatch.ai.MadeUpHistory;
import org.egov.fieldwatch.ai.WordingModel;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;

/** The wording of one flag, with a made-up Claude. */
@SpringBootTest(properties = {"fieldwatch.ai.enabled=true", "fieldwatch.ai.wording=true", "fieldwatch.ai.first-run-ms=86400000",
        "fieldwatch.day=2026-01-15", "fieldwatch.timezone=Asia/Kolkata"})
@AutoConfigureMockMvc
class WordingApiTest {
    private static final String GOOD = "24 deliveries were saved in 10 minutes. The limit is 20.";
    private static EmbeddedPostgres postgres;

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) throws IOException {
        postgres = EmbeddedPostgres.start();
        registry.add("spring.datasource.url", () -> postgres.getJdbcUrl("postgres", "postgres"));
        registry.add("fieldwatch.auth.users", () -> "d:" + TestUsers.hash() + ",other:" + TestUsers.hash());
    }

    @Autowired MockMvc mvc;
    @Autowired JdbcClient db;
    @Autowired FlagExplainer explainer;
    @MockBean WordingModel claude;
    final List<String> sent = new ArrayList<>();
    String answer;
    long flag;

    @BeforeEach
    void load() {
        db.sql("TRUNCATE outbox, flag_event, flag, assignment, ai_insight, ai_run, ai_wording").update();
        MadeUpHistory.load(db);
        flag = db.sql("SELECT min(id) FROM flag WHERE rule_id = 'R-RATE-01'").query(Long.class).single();
        evidence("{\"deliveries\": 24, \"window_start\": \"2026-01-15T04:30:00Z\", \"product\": \"SECRET-PRODUCT\"}");
        db.sql("UPDATE flag SET measured = 24, threshold = 20, context = '{\"finding\": \"SECRET-NOTE\"}' WHERE id = ?").param(flag).update();
        sent.clear();
        answer = GOOD;
        ReflectionTestUtils.setField(explainer, "pausedUntil", java.time.Instant.MIN);
        reset(claude);
        when(claude.word(any(), any())).thenAnswer(call -> {
            sent.add(call.getArgument(1));
            return new WordingModel.Answer(answer, "made-up-model");
        });
    }

    void evidence(String json) {
        db.sql("UPDATE flag SET evidence = ?::jsonb WHERE id = ?").params(json, flag).update();
    }

    ResultActions wording(String user) throws Exception {
        return mvc.perform(get("/api/flags/" + flag + "/wording").header("Authorization", "Bearer " + TestUsers.signIn(mvc, user)));
    }

    void expectRule() throws Exception {
        wording("d").andExpect(status().isOk()).andExpect(jsonPath("$.source").value("RULE"))
                .andExpect(jsonPath("$.text").value("24 deliveries were recorded in 10 minutes. The limit is 20."));
    }

    @Test
    void sendsOnlyCountsAndTimesAndSavesTheText() throws Exception {
        for (int i = 0; i < 2; i++) wording("d").andExpect(jsonPath("$.source").value("AI")).andExpect(jsonPath("$.text").value(GOOD));

        String worker = db.sql("SELECT worker_ref FROM flag WHERE id = ?").param(flag).query(String.class).single();
        String area = db.sql("SELECT area_path FROM flag WHERE id = ?").param(flag).query(String.class).single();
        assertThat(sent).singleElement().asString().contains("15 January, 10:00", "24", "20").doesNotContain("SECRET", worker, area, "made-up");
    }

    @Test
    void newEvidenceGivesANewText() throws Exception {
        wording("d");
        evidence("{\"deliveries\": 24, \"late_records\": 3}");
        wording("d").andExpect(jsonPath("$.source").value("AI"));
        verify(claude, times(2)).word(any(), any());
    }

    @Test
    void aTextWithAProblemIsNotShownOrPaidForTwice() throws Exception {
        for (String bad : List.of("24 deliveries, 4 over the limit.", "Too many deliveries.", "24 fake deliveries.", " ", "24 " + "x".repeat(400))) {
            db.sql("TRUNCATE ai_wording").update();
            sent.clear();
            answer = bad;
            expectRule();
            expectRule();
            assertThat(sent).as(bad).hasSize(1);
        }
    }

    @Test
    void whenClaudeIsAwayTheRuleSpeaksAndNobodyWaitsAgain() throws Exception {
        reset(claude);
        when(claude.word(any(), any())).thenThrow(new InsightModel.Unavailable("away", null));
        expectRule();
        expectRule();
        verify(claude, times(1)).word(any(), any());
    }

    @Test
    void aFlagInAnotherAreaIsNotFoundAndNothingIsSent() throws Exception {
        wording("other").andExpect(status().isNotFound());
        assertThat(sent).isEmpty();
    }
}
