package org.egov.fieldwatch;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.contains;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Map;
import org.egov.fieldwatch.checks.Finding;
import org.egov.fieldwatch.checks.Rule;
import org.egov.fieldwatch.checks.RuleBook;
import org.egov.fieldwatch.checks.signals.DeliveriesInWindowTest;
import org.egov.fieldwatch.checks.signals.WorkerDeliveries;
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
        registry.add("fieldwatch.tenant", () -> "aa");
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
        return TestRules.run(new WorkerDeliveries(), rate, "c1", DeliveriesInWindowTest.deliveries(count, "W-1", DeliveriesInWindowTest.START),
                DeliveriesInWindowTest.START, LocalDate.of(2026, 1, 15), ZoneId.of("Asia/Kolkata")).get(0);
    }

    /** A flag of any rule in rules.yaml, also one without a check yet. */
    void raise(String ruleId, String worker, String area, String day, Instant at) {
        Rule rule = rules.rules().stream().filter(r -> r.id().equals(ruleId)).findFirst().orElseThrow();
        assertThat(findings.save(new Finding(rule, "c1", worker, area, LocalDate.parse(day), BigDecimal.valueOf(35), BigDecimal.valueOf(20),
                at, Map.of()), at)).isTrue();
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
    void aFlagSaysWhichStateCampaignAndAreaItIsAbout() throws Exception {
        call(get("/api/flags")).andExpect(jsonPath("$.items[0].tenant").value("aa")).andExpect(jsonPath("$.items[0].campaign").value("c1"))
                .andExpect(jsonPath("$.items[0].area_path").value("d1/b1/a1/"));
        call(get("/api/flags/" + id)).andExpect(jsonPath("$.tenant").value("aa")).andExpect(jsonPath("$.campaign").value("c1"));
        db.sql("UPDATE flag SET tenant = NULL").update(); // raised before the column existed
        call(get("/api/flags/" + id)).andExpect(status().isOk()).andExpect(jsonPath("$.tenant").isEmpty());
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
    void dismissNeedsAReasonButNoNote() throws Exception {
        move("{\"action\":\"DISMISS\",\"row_version\":1}").andExpect(status().is(422)).andExpect(jsonPath("$.fields").value(contains("reason_code")));
        move("{\"action\":\"DISMISS\",\"row_version\":1,\"reason_code\":\"OTHER\"}").andExpect(jsonPath("$.status").value("DISMISSED"));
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
    void theExamplesOnTheApiPageCloseAFlag() throws Exception {
        String spec = mvc.perform(get("/v3/api-docs")).andReturn().getResponse().getContentAsString();
        var body = new ObjectMapper().readTree(spec).at("/paths/~1api~1flags~1{id}~1transition/post/requestBody/content/application~1json");
        assertThat(body.at("/schema/$ref").asText()).endsWith("/TransitionRequest");
        for (String name : new String[] {"1. Start the review", "2. Confirm", "3. Record the action", "4. Close"}) {
            move(body.at("/examples").path(name).path("value").toString()).andExpect(status().isOk());
        }
        call(get("/api/flags/" + id)).andExpect(jsonPath("$.status").value("CLOSED"));
        raise("R-RATE-01", "W-9", "d1/b1/a1/", "2026-01-15", NOW);
        id = db.sql("SELECT id FROM flag WHERE worker_ref = 'W-9'").query(Long.class).single();
        move(body.at("/examples").path("Or dismiss").path("value").toString()).andExpect(jsonPath("$.status").value("DISMISSED"));
    }

    @Test
    void mostUrgentFirstPageByPage() throws Exception {
        raise("R-HOURS-01", "W-2", "d1/b1/a1/", "2026-01-16", NOW);
        raise("R-DUP-01", "W-3", "d1/b1/a1/", "2026-01-17", NOW);
        raise("R-RATE-01", "W-4", "d1/b1/a1/", "2026-01-15", NOW.minusSeconds(60)); // its review is due first
        call(get("/api/flags")).andExpect(jsonPath("$.items[*].worker_ref").value(contains("W-4", "W-1", "W-2", "W-3")));
        call(get("/api/flags?limit=3")).andExpect(jsonPath("$.items.length()").value(3)).andExpect(jsonPath("$.next_cursor").value("3"));
        call(get("/api/flags?limit=3&cursor=3")).andExpect(jsonPath("$.items[*].worker_ref").value(contains("W-3")))
                .andExpect(jsonPath("$.next_cursor").isEmpty());
        call(get("/api/flags?limit=4")).andExpect(jsonPath("$.next_cursor").isEmpty());
        for (String wrong : new String[] {"limit=0", "limit=201", "cursor=-1", "status=OPEN", "status=new", "severity=HIGH"}) {
            call(get("/api/flags?" + wrong)).andExpect(status().is(422)).andExpect(jsonPath("$.fields[0]").value(wrong.split("=")[0]));
        }
    }

    @Test
    void whatCanStillBeDecidedComesBeforeReportedFlags() throws Exception {
        raise("R-LOAD-01", "W-3", "d1/b1/a1/", "2026-01-17", NOW); // low, but still with the field supervisor
        db.sql("UPDATE flag SET level = 2 WHERE id = ?").param(id).update();
        for (String sort : new String[] {"", "?sort=suggested"}) {
            call(get("/api/flags" + sort)).andExpect(jsonPath("$.items[0].severity").value("low")).andExpect(jsonPath("$.items[1].id").value(id));
        }
    }

    @Test
    void eachFilterNarrowsTheList() throws Exception {
        raise("R-HOURS-01", "W-2", "d1/b1/a1/", "2026-01-16", NOW);
        raise("R-LOAD-01", "W-3", "d1/b1/a1/", "2026-01-17", NOW);
        Map<String, Integer> expected = Map.of("severity=low", 1, "rule_id=R-HOURS-01", 1, "from=2026-01-16", 2, "to=2026-01-16", 2,
                "status=IN_REVIEW", 0, "status=NEW,CLOSED", 3, "area=d2/", 0, "escalated=false", 3);
        for (var filter : expected.entrySet()) {
            call(get("/api/flags?" + filter.getKey())).andExpect(jsonPath("$.total").value(filter.getValue()));
        }
    }

    @Test
    void aFlagAboutAnAreaHasNoWorker() throws Exception {
        raise("R-SKIP-01", null, "d1/b1/a1/", "2026-01-15", NOW);
        raise("R-SKIP-01", null, "d1/b1/a2/", "2026-01-15", NOW); // another area on the same day is another flag
        long area = db.sql("SELECT id FROM flag WHERE worker_ref IS NULL AND area_path = 'd1/b1/a1/'").query(Long.class).single();
        call(get("/api/flags/" + area)).andExpect(jsonPath("$.worker_ref").isEmpty())
                .andExpect(jsonPath("$.explanation").value("35% of the children or households expected by this day of the round have no recorded visit. The limit is 20%."));
        call(get("/api/flags/" + area + "/activity")).andExpect(status().isOk()).andExpect(jsonPath("$.other_flags").isEmpty());
    }

    @Test
    void otherFlagsOfTheWorkerStayInsideTheUsersAreas() throws Exception {
        raise("R-HOURS-01", "W-1", "d1/b1/a1/", "2026-01-15", NOW);
        raise("R-DUP-01", "W-1", "d2/b9/a9/", "2026-01-15", NOW);
        int own = db.sql("SELECT id FROM flag WHERE rule_id = 'R-HOURS-01'").query(Integer.class).single();
        call(get("/api/flags/" + id + "/activity")).andExpect(jsonPath("$.other_flags").value(contains(own)));
    }

    @Test
    void aFinishedFlagKeepsTheNumbersItWasDecidedOn() throws Exception {
        move("{\"action\":\"DISMISS\",\"row_version\":1,\"reason_code\":\"BULK_ENTRY\",\"note\":\"Entered later\"}").andExpect(status().isOk());
        assertThat(findings.save(finding(60), NOW.plusSeconds(300))).isFalse();
        call(get("/api/flags/" + id)).andExpect(jsonPath("$.measured").value(21));
    }

    @Test
    void auditTrailCannotBeChanged() {
        assertThatThrownBy(() -> db.sql("UPDATE flag_event SET actor = 'x'").update()).hasMessageContaining("insert only");
        assertThatThrownBy(() -> db.sql("DELETE FROM flag_event").update()).hasMessageContaining("insert only");
    }
}
