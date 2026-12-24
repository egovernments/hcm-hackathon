package org.egov.fieldwatch;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.hasKey;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import org.egov.fieldwatch.checks.Finding;
import org.egov.fieldwatch.checks.RuleBook;
import org.egov.fieldwatch.store.FindingStore;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;

/** A penalty for the field supervisor who let a flag pass its time limit. */
@SpringBootTest
@AutoConfigureMockMvc
class PenaltyApiTest {
    private static final Instant NOW = Instant.parse("2026-01-15T06:00:00Z");

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) throws IOException {
        EmbeddedPostgres postgres = EmbeddedPostgres.start();
        registry.add("spring.datasource.url", () -> postgres.getJdbcUrl("postgres", "postgres"));
        registry.add("fieldwatch.auth.users", () -> String.join(",", List.of("s1", "s2", "block", "d", "d2", "m", "both").stream()
                .map(u -> u + ":" + TestUsers.hash()).toList()));
        registry.add("fieldwatch.tenant", () -> "aa");
        registry.add("fieldwatch.campaign", () -> "c1");
    }

    @Autowired MockMvc mvc;
    @Autowired FindingStore findings;
    @Autowired RuleBook rules;
    @Autowired JdbcClient db;
    long id;

    @BeforeEach
    void oneReportedFlag() {
        db.sql("TRUNCATE outbox, flag_event, flag, assignment, penalty").update();
        db.sql("""
                INSERT INTO assignment VALUES ('s1','d1/b1/a1/',1,'s1@example.org'), ('block','d1/b1/',1,'block@example.org'), ('s2','d2/b1/',1,'s2@example.org'),
                  ('d','d1/',2,'d@example.org'), ('d2','d2/',2,'d2@example.org'), ('m','d1/',3,'m@example.org')""").update();
        id = raise("d1/b1/a1/");
        assertThat(findings.escalate(NOW.plusSeconds(120))).isEqualTo(1);
    }

    long raise(String area) {
        findings.save(new Finding(rules.rules().get(0), "c1", "W-1", area, LocalDate.parse("2026-01-15"), BigDecimal.valueOf(35), BigDecimal.valueOf(20), NOW,
                Map.of()), NOW);
        return db.sql("SELECT max(id) FROM flag").query(Long.class).single();
    }

    ResultActions give(String user, String rest) throws Exception {
        return DigitCalls.call(mvc, user, "aa", "/penalty/v1/_create", "'Penalty':{" + rest + "}");
    }

    ResultActions give(String user) throws Exception {
        return give(user, "'flagId':" + id + ",'tenantId':'aa'");
    }

    ResultActions flag(String user) throws Exception {
        return DigitCalls.call(mvc, user, "aa", "/flag/v1/_search?limit=5&offset=0", "'Flag':{'id':[" + id + "]}");
    }

    void fails(ResultActions answer, int status, String code) throws Exception {
        answer.andExpect(status().is(status)).andExpect(jsonPath("$.Errors[0].code").value(code));
        assertThat(db.sql("SELECT count(*) FROM flag_event WHERE action = 'PENALIZED'").query(Integer.class).single()).isZero();
    }

    @ParameterizedTest
    @ValueSource(strings = {"d", "m"})
    void thePeopleAboveGiveItAndEveryoneSeesIt(String user) throws Exception {
        String before = db.sql("SELECT f::text FROM flag f").query(String.class).single();
        flag(user).andExpect(jsonPath("$.Flags[0].penalty").isEmpty()).andExpect(jsonPath("$.Flags[0]", hasKey("penalty")));
        give(user, "'flagId':" + id + ",'tenantId':'aa','comments':' Third time this week '").andExpect(status().isAccepted())
                .andExpect(jsonPath("$.ResponseInfo.status").value("successful"))
                .andExpect(jsonPath("$.Penalty.flagId").value(id)).andExpect(jsonPath("$.Penalty.tenantId").value("aa"))
                .andExpect(jsonPath("$.Penalty.supervisorId").value("s1")).andExpect(jsonPath("$.Penalty.supervisorName").value("s1"))
                .andExpect(jsonPath("$.Penalty.givenBy").value(user)).andExpect(jsonPath("$.Penalty.givenByName").value(user))
                .andExpect(jsonPath("$.Penalty.givenAt").isNumber()).andExpect(jsonPath("$.Penalty.comments").value("Third time this week"));
        for (String reader : List.of("d", "m", "s1")) {
            flag(reader).andExpect(jsonPath("$.Flags[0].penalty.supervisorId").value("s1")).andExpect(jsonPath("$.Flags[0].penalty.givenBy").value(user))
                    .andExpect(jsonPath("$.Flags[0].trail[*].action").value(contains("RAISED", "ESCALATED", "PENALIZED")))
                    .andExpect(jsonPath("$.Flags[0].trail[2].actor").value(user)).andExpect(jsonPath("$.Flags[0].trail[2].comments").value("Third time this week"))
                    .andExpect(jsonPath("$.Flags[0].auditDetails.lastModifiedBy").value("engine"));
        }
        assertThat(db.sql("SELECT f::text FROM flag f").query(String.class).single()).as("the flag itself").isEqualTo(before);
    }

    @Test
    void aFieldSupervisorCannotGiveOne() throws Exception {
        fails(give("s1"), 403, "NOT_AUTHORIZED");
        // Someone who is above another area, but only the field supervisor of this one.
        db.sql("INSERT INTO assignment VALUES ('both','d1/b1/a1/',1,'b@example.org'), ('both','d2/',2,'b@example.org')").update();
        fails(give("both"), 403, "NOT_AUTHORIZED");
    }

    @ParameterizedTest
    @CsvSource({"d,400,NOT_REPORTED", "m,400,NOT_REPORTED", "s1,403,NOT_AUTHORIZED", "d2,400,NON_EXISTENT_ENTITY"})
    void aFlagThatIsNotReportedHasNone(String user, int status, String code) throws Exception {
        db.sql("UPDATE flag SET level = 1").update();
        fails(give(user), status, code);
    }

    @Test
    void aFlagOfAnotherAreaDoesNotExist() throws Exception {
        fails(give("d2"), 400, "NON_EXISTENT_ENTITY");
        fails(give("d", "'flagId':999999,'tenantId':'aa'"), 400, "NON_EXISTENT_ENTITY");
        fails(give("d", "'flagId':" + id + ",'tenantId':'bb'"), 400, "TENANT_ID_INVALID");
    }

    @Test
    void thereIsOnlyOnePerFlag() throws Exception {
        give("d").andExpect(status().isAccepted()).andExpect(jsonPath("$.Penalty.comments").isEmpty());
        give("m").andExpect(status().isBadRequest()).andExpect(jsonPath("$.Errors[0].code").value("DUPLICATE_PENALTY"));
        assertThat(db.sql("SELECT given_by FROM penalty").query(String.class).list()).containsExactly("d");
        assertThat(db.sql("SELECT count(*) FROM flag_event WHERE action = 'PENALIZED'").query(Integer.class).single()).isEqualTo(1);
    }

    @Test
    void anAreaWithoutAFieldSupervisorHasNobodyToPenalise() throws Exception {
        db.sql("DELETE FROM assignment WHERE level = 1").update();
        fails(give("d"), 400, "NO_SUPERVISOR");
    }

    @Test
    void theSmallestAreaCountsAndThenWhoWorkedOnTheFlagLast() throws Exception {
        db.sql("INSERT INTO assignment VALUES ('a-colleague','d1/b1/a1/',1,'c@example.org')").update();
        db.sql("INSERT INTO flag_event (flag_id, actor, action, at) VALUES (?, 's1', 'START_REVIEW', now()), (?, 'block', 'CONTEXT_UPDATED', now())").params(id, id).update();
        give("d").andExpect(jsonPath("$.Penalty.supervisorId").value("s1"));
        db.sql("TRUNCATE penalty, flag_event").update();
        give("d").andExpect(jsonPath("$.Penalty.supervisorId").value("a-colleague")); // nobody opened it: the first by user id
    }

    @Test
    void aWrongRequestNamesTheField() throws Exception {
        give("d", "'tenantId':'aa'").andExpect(jsonPath("$.Errors[0].code").value("MISSING_FIELD")).andExpect(jsonPath("$.Errors[0].params").value(contains("Penalty.flagId")));
        give("d", "'flagId':" + id).andExpect(jsonPath("$.Errors[0].code").value("MISSING_FIELD")).andExpect(jsonPath("$.Errors[0].params").value(contains("Penalty.tenantId")));
        DigitCalls.call(mvc, "d", "aa", "/penalty/v1/_create", "").andExpect(status().isBadRequest()).andExpect(jsonPath("$.Errors[0].code").value("MISSING_FIELD"));
        String asked = "'flagId':" + id + ",'tenantId':'aa','comments':'";
        give("d", asked + "x".repeat(501) + "'").andExpect(jsonPath("$.Errors[0].code").value("INVALID_ENTITY"))
                .andExpect(jsonPath("$.Errors[0].params").value(contains("Penalty.comments")));
        give("d", asked + "x".repeat(500) + "'").andExpect(status().isAccepted());
    }

    /** This engine checks the records by itself, so the dashboard hides its button. */
    @Test
    void nobodyStartsAnAnalysisOfAnEngineThatRunsByItself() throws Exception {
        DigitCalls.call(mvc, "m", "aa", "/analysis/v1/_search?limit=5&offset=0", "'Analysis':{'campaignNumber':'c1'}").andExpect(status().isOk())
                .andExpect(jsonPath("$.Current.mode").value("AUTOMATIC")).andExpect(jsonPath("$.Current.mayStart").value(false))
                .andExpect(jsonPath("$.TotalCount").value(0));
        fails(DigitCalls.call(mvc, "m", "aa", "/analysis/v1/_create", "'Analysis':{'tenantId':'aa','campaignNumber':'c1'}"), 400, "ANALYSIS_AUTOMATIC");
    }
}
