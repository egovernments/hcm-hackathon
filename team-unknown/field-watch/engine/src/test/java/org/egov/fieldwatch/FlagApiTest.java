package org.egov.fieldwatch;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.time.Instant;
import java.time.ZoneId;
import org.egov.fieldwatch.checks.DeliveryRateCheck;
import org.egov.fieldwatch.checks.Finding;
import org.egov.fieldwatch.checks.Rule;
import org.egov.fieldwatch.checks.RuleBook;
import org.egov.fieldwatch.store.FindingStore;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

@SpringBootTest
@AutoConfigureMockMvc
class FlagApiTest {
    private static final Instant NOW = Instant.parse("2026-01-15T06:00:00Z");
    private static EmbeddedPostgres postgres;

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) throws IOException {
        postgres = EmbeddedPostgres.start();
        registry.add("spring.datasource.url", () -> postgres.getJdbcUrl("postgres", "postgres"));
        registry.add("fieldwatch.auth.users", TestUsers::all);
    }

    @Autowired MockMvc mvc;
    @Autowired FindingStore findings;
    @Autowired RuleBook rules;
    @Autowired JdbcClient db;
    long id;
    String token;

    @BeforeEach
    void oneFlag() throws Exception {
        db.sql("TRUNCATE outbox, flag_event, flag, assignment").update();
        db.sql("INSERT INTO assignment VALUES ('s1','d1/b1/a1/',1,'s1@example.org'), ('s10','d1/b1/a10/',1,'s10@example.org'), ('d','d1/',2,'d@example.org')").update();
        assertThat(findings.save(finding(21), NOW)).isTrue();
        id = db.sql("SELECT id FROM flag").query(Long.class).single();
        token = TestUsers.signIn(mvc, "s1"); // field supervisor of the flag's area, so they can act on it at once
    }

    Finding finding(int count) {
        Rule rate = rules.rules().stream().filter(r -> r.id().equals("R-RATE-01")).findFirst().orElseThrow();
        return new DeliveryRateCheck().run(DeliveryRateCheckTest.deliveries(count, "W-1", DeliveryRateCheckTest.START),
                rate, "c1", ZoneId.of("Asia/Kolkata")).get(0);
    }

    ResultActions call(MockHttpServletRequestBuilder request) throws Exception {
        return mvc.perform(request.header("Authorization", "Bearer " + token));
    }

    ResultActions move(String body) throws Exception {
        return call(post("/api/flags/" + id + "/transition").contentType("application/json").content(body));
    }

    ResultActions context(String body) throws Exception {
        return call(patch("/api/flags/" + id + "/context").contentType("application/json").content(body));
    }

    @Test
    void refusesCallsWithoutTheToken() throws Exception {
        mvc.perform(get("/api/flags")).andExpect(status().isUnauthorized());
        mvc.perform(get("/health")).andExpect(status().isOk());
    }

    @Test
    void dashboardOnLocalhostMayCallTheApi() throws Exception {
        mvc.perform(options("/api/flags/1/context").header("Origin", "http://localhost:3000")
                        .header("Access-Control-Request-Method", "PATCH")
                        .header("Access-Control-Request-Headers", "authorization,content-type"))
                .andExpect(status().isOk()).andExpect(header().string("Access-Control-Allow-Origin", "http://localhost:3000"));
        mvc.perform(options("/api/flags").header("Origin", "https://example.org").header("Access-Control-Request-Method", "GET"))
                .andExpect(status().isForbidden());
        mvc.perform(get("/api/flags").header("Origin", "http://localhost:3000")).andExpect(status().isUnauthorized());
    }

    @Test
    void secondRunAddsEvidenceButNoFlagAlertOrVersion() throws Exception {
        assertThat(findings.save(finding(24), NOW.plusSeconds(300))).isFalse();
        call(get("/api/flags/" + id)).andExpect(jsonPath("$.measured").value(24)).andExpect(jsonPath("$.row_version").value(1))
                .andExpect(jsonPath("$.explanation").value("24 deliveries were recorded in 10 minutes. The limit is 20."));
        assertThat(db.sql("SELECT recipient FROM outbox").query(String.class).list()).containsExactly("s1@example.org");
        assertThat(db.sql("SELECT count(*) FROM flag").query(Long.class).single()).isEqualTo(1);
    }

    @Test
    void fullCycleLeavesATrail() throws Exception {
        move("{\"action\":\"START_REVIEW\",\"row_version\":1}").andExpect(jsonPath("$.status").value("IN_REVIEW"))
                .andExpect(jsonPath("$.ack_due_at").isEmpty()).andExpect(jsonPath("$.allowed_actions[0]").value("CONFIRM"));
        move("{\"action\":\"CONFIRM\",\"row_version\":2}").andExpect(status().is(422))
                .andExpect(jsonPath("$.fields[0]").value("context.finding"));
        move("{\"action\":\"CONFIRM\",\"row_version\":2,\"context\":{\"finding\":\"Entered together\"}}").andExpect(status().isOk());
        move("{\"action\":\"RECORD_ACTION\",\"row_version\":3,\"context\":{\"action_type\":\"RETRAIN\"}}").andExpect(status().isOk());
        move("{\"action\":\"CLOSE\",\"row_version\":4,\"context\":{\"outcome\":\"Records at the door\"}}")
                .andExpect(jsonPath("$.status").value("CLOSED")).andExpect(jsonPath("$.allowed_actions").isEmpty())
                .andExpect(jsonPath("$.trail.length()").value(5)).andExpect(jsonPath("$.context.finding").value("Entered together"));
        context("{\"row_version\":5,\"context\":{\"finding\":\"x\"}}").andExpect(jsonPath("$.code").value("FINAL"));
    }

    @Test
    void dismissNeedsReasonAndNote() throws Exception {
        move("{\"action\":\"DISMISS\",\"row_version\":1}").andExpect(status().is(422)).andExpect(jsonPath("$.fields.length()").value(2));
        move("{\"action\":\"DISMISS\",\"row_version\":1,\"reason_code\":\"BULK_ENTRY\",\"note\":\"Entered later\"}")
                .andExpect(jsonPath("$.status").value("DISMISSED"));
    }

    @Test
    void refusesSkippedStepsAndStaleVersions() throws Exception {
        move("{\"action\":\"CLOSE\",\"row_version\":1,\"context\":{\"outcome\":\"x\"}}").andExpect(jsonPath("$.code").value("MOVE_NOT_ALLOWED"));
        move("{\"action\":\"START_REVIEW\",\"row_version\":1}").andExpect(status().isOk());
        move("{\"action\":\"DISMISS\",\"row_version\":1,\"reason_code\":\"OTHER\",\"note\":\"x\"}").andExpect(status().isConflict());
        move("{\"action\":\"NOPE\",\"row_version\":2}").andExpect(status().is(422)).andExpect(jsonPath("$.fields[0]").value("action"));
    }

    @Test
    void contextChangesOnlyWhatIsSent() throws Exception {
        context("{\"row_version\":1,\"context\":{\"contact_made\":\"CALL\",\"finding\":\"Late shift\"}}").andExpect(status().isOk());
        context("{\"row_version\":2,\"context\":{\"contact_made\":null}}").andExpect(jsonPath("$.context.contact_made").doesNotExist())
                .andExpect(jsonPath("$.context.finding").value("Late shift")).andExpect(jsonPath("$.status").value("NEW"));
        context("{\"row_version\":3,\"context\":{\"status\":\"CLOSED\"}}").andExpect(status().is(422));
        context("{\"row_version\":3,\"context\":{\"linked_flag_ids\":[999999]}}").andExpect(status().is(422));
    }

    @Test
    void listFiltersAndSummary() throws Exception {
        call(get("/api/flags?status=NEW,IN_REVIEW&severity=high&area=d1/b1/&rule_id=R-RATE-01&from=2026-01-15&to=2026-01-15"))
                .andExpect(jsonPath("$.total").value(1)).andExpect(jsonPath("$.items[0].worker_ref").value("W-1"))
                .andExpect(jsonPath("$.next_cursor").isEmpty());
        call(get("/api/flags?escalated=true")).andExpect(jsonPath("$.total").value(0));
        call(get("/api/flags?area=d1/b1")).andExpect(status().is(422));
        call(get("/api/flags/summary")).andExpect(jsonPath("$.open").value(1)).andExpect(jsonPath("$.areas[0].high").value(1));
        call(get("/api/flags/" + id + "/activity")).andExpect(jsonPath("$.worker_ref").value("W-1"));
        call(get("/api/flags/999999")).andExpect(status().isNotFound());
        call(get("/api/flags/abc")).andExpect(status().is(422));
    }

    @Test
    void auditTrailCannotBeChanged() {
        assertThatThrownBy(() -> db.sql("UPDATE flag_event SET actor = 'x'").update()).hasMessageContaining("insert only");
        assertThatThrownBy(() -> db.sql("DELETE FROM flag_event").update()).hasMessageContaining("insert only");
    }
}
