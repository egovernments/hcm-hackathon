package org.egov.fieldwatch;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.stream.IntStream;
import org.egov.fieldwatch.checks.Delivery;
import org.egov.fieldwatch.checks.Rule;
import org.egov.fieldwatch.checks.RuleBook;
import org.egov.fieldwatch.learn.LimitAdvisor;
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

/** Flags are inserted directly with the measured value each test needs. The rate rule starts with a limit of 20. */
@SpringBootTest
@AutoConfigureMockMvc
class SuggestionApiTest {
    private static final OffsetDateTime AT = OffsetDateTime.parse("2026-01-15T06:00:00Z");
    private static final String STRICT = "THRESHOLD_TOO_STRICT";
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
    int count;
    String district, field;

    @BeforeEach
    void empty() throws Exception {
        db.sql("TRUNCATE outbox, flag_event, flag, assignment, suggestion").update();
        db.sql("DELETE FROM rule_version WHERE version > 1").update();
        db.sql("INSERT INTO assignment VALUES ('s1','d1/b1/a1/',1,'s1@example.org'), ('d','d1/',2,'d@example.org')").update();
        findings.saveRules(rules.rules());
        district = TestUsers.signIn(mvc, "d");
        field = TestUsers.signIn(mvc, "s1");
    }

    void flag(int measured, String status, String reason) {
        flag(measured, status, reason, "d1/b1/a1/");
    }

    void flag(int measured, String status, String reason, String area) {
        long id = db.sql("""
                INSERT INTO flag (fingerprint, rule_id, rule_version, severity, campaign, worker_ref, area_path, day,
                                  measured, threshold, evidence, status, event_at, detected_at)
                VALUES (?, 'R-RATE-01', 1, 'high', 'c1', 'W-1', ?, ?, ?, 20, '{}', ?, ?, ?) RETURNING id""")
                .params("f" + count++, area, LocalDate.parse("2026-01-15"), measured, status, AT, AT).query(Long.class).single();
        if (reason != null) {
            db.sql("INSERT INTO flag_event (flag_id, actor, action, to_status, reason_code, note, at) VALUES (?, 'd', 'DISMISS', 'DISMISSED', ?, 'x', ?)")
                    .params(id, reason, AT).update();
        }
    }

    void dismiss(int... measured) {
        for (int m : measured) flag(m, "DISMISSED", STRICT);
    }

    ResultActions read(String path) throws Exception {
        return mvc.perform(get(path).header("Authorization", "Bearer " + district));
    }

    ResultActions decide(String token, long id, String body) throws Exception {
        return mvc.perform(post("/api/suggestions/" + id + "/decision").header("Authorization", "Bearer " + token)
                .contentType("application/json").content(body));
    }

    long suggestionId() throws Exception {
        String json = read("/api/suggestions").andExpect(jsonPath("$.length()").value(1)).andReturn().getResponse().getContentAsString();
        return ((Number) JsonPath.read(json, "$[0].id")).longValue();
    }

    int limitInUse() {
        return rules.active().stream().filter(r -> r.id().equals("R-RATE-01")).findFirst().orElseThrow().intParam("max_events");
    }

    @Test
    void threeDismissalsGiveASuggestionWithItsEvidence() throws Exception {
        dismiss(21, 22, 23);
        flag(30, "CLOSED", null);
        read("/api/suggestions").andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].rule_id").value("R-RATE-01"))
                .andExpect(jsonPath("$[0].rule_title").value("Unusually many deliveries in a short time"))
                .andExpect(jsonPath("$[0].param").value("max_events"))
                .andExpect(jsonPath("$[0].current_value").value(20))
                .andExpect(jsonPath("$[0].proposed_value").value(23))
                .andExpect(jsonPath("$[0].evidence.dismissals").value(3))
                .andExpect(jsonPath("$[0].evidence.reasons." + STRICT).value(3))
                .andExpect(jsonPath("$[0].evidence.largest_dismissed_measured").value(23))
                .andExpect(jsonPath("$[0].evidence.smallest_confirmed_measured").value(30))
                .andExpect(jsonPath("$[0].evidence.would_remove").value(3))
                .andExpect(jsonPath("$[0].evidence.confirmed_kept").value(1))
                .andExpect(jsonPath("$[0].note").value("Raising the limit from 20 to 23 would have removed 3 of 3 false alarms and kept 1 of 1 confirmed flags."))
                .andExpect(jsonPath("$[0].decision").isEmpty());
        assertThat(limitInUse()).as("a suggestion alone changes nothing").isEqualTo(20);
    }

    @Test
    void aConfirmedFlagHoldsTheSuggestionDown() throws Exception {
        dismiss(21, 22, 23);
        flag(22, "VALIDATED", null);
        read("/api/suggestions").andExpect(jsonPath("$[0].proposed_value").value(21))
                .andExpect(jsonPath("$[0].evidence.would_remove").value(1));
    }

    @Test
    void reasonsThatDoNotBlameTheLimitAreNotCounted() throws Exception {
        dismiss(21, 22);
        flag(23, "DISMISSED", "APPROVED_HOURS");
        read("/api/suggestions").andExpect(jsonPath("$.length()").value(0));
    }

    @Test
    void approvingSavesANewVersionAndTheEngineUsesIt() throws Exception {
        dismiss(21, 22, 23);
        decide(district, suggestionId(), "{\"decision\":\"APPROVE\",\"note\":\"Bulk entry is normal here\"}").andExpect(status().isOk())
                .andExpect(jsonPath("$.suggestion.decision").value("APPROVE"))
                .andExpect(jsonPath("$.suggestion.decided_by").value("d"))
                .andExpect(jsonPath("$.rule.version").value(2))
                .andExpect(jsonPath("$.rule.params.max_events").value(23))
                .andExpect(jsonPath("$.rule.params.window_minutes").value(10))
                .andExpect(jsonPath("$.rule.approved_by").value("d"))
                .andExpect(jsonPath("$.rule.pending_suggestions").value(0));

        assertThat(db.sql("SELECT DISTINCT rule_version FROM flag").query(Integer.class).list()).containsExactly(1);
        assertThat(db.sql("SELECT note FROM rule_version WHERE version = 2").query(String.class).single()).isEqualTo("Bulk entry is normal here");
        assertThat(rules.run(deliveries(23), "c1", ZoneOffset.UTC)).isEmpty();
        assertThat(rules.run(deliveries(24), "c1", ZoneOffset.UTC)).singleElement()
                .satisfies(f -> {
                    assertThat(f.rule().version()).isEqualTo(2);
                    assertThat(findings.save(f, AT.toInstant())).isTrue();
                });
        findings.saveRules(rules.rules()); // what a restart does
        assertThat(limitInUse()).as("the approved limit survives a restart").isEqualTo(23);
    }

    static List<Delivery> deliveries(int n) {
        Instant start = AT.toInstant();
        return IntStream.range(0, n).mapToObj(i -> new Delivery("W-1", "d1/b1/a1/", start.plusSeconds(i), start.plusSeconds(i))).toList();
    }

    @Test
    void aRejectedSuggestionComesBackOnlyAfterMoreDismissals() throws Exception {
        dismiss(21, 22, 23);
        decide(district, suggestionId(), "{\"decision\":\"REJECT\"}").andExpect(status().isOk())
                .andExpect(jsonPath("$.suggestion.decision").value("REJECT")).andExpect(jsonPath("$.rule").isEmpty());
        assertThat(limitInUse()).isEqualTo(20);
        read("/api/suggestions").andExpect(jsonPath("$.length()").value(0));
        read("/api/suggestions?decision=ALL").andExpect(jsonPath("$.length()").value(1));
        dismiss(22);
        read("/api/suggestions").andExpect(jsonPath("$.length()").value(1));
    }

    @Test
    void aDecidedSuggestionCannotBeDecidedAgain() throws Exception {
        dismiss(21, 22, 23);
        long id = suggestionId();
        decide(district, id, "{\"decision\":\"APPROVE\"}").andExpect(status().isOk());
        decide(district, id, "{\"decision\":\"APPROVE\"}").andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("CHANGED"));
        assertThat(limitInUse()).isEqualTo(23);
    }

    @Test
    void nobodyCanApproveANumberTheyHaveNotSeen() throws Exception {
        dismiss(21, 22, 23);
        long seen = suggestionId();
        flag(22, "VALIDATED", null); // now only 21 is safe
        decide(district, seen, "{\"decision\":\"APPROVE\"}").andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("CHANGED"));
        assertThat(limitInUse()).isEqualTo(20);
        assertThat(suggestionId()).isNotEqualTo(seen);
    }

    @Test
    void aFieldSupervisorCanReadButNotDecide() throws Exception {
        dismiss(21, 22, 23);
        long id = suggestionId();
        decide(field, id, "{\"decision\":\"APPROVE\"}").andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("READ_ONLY"));
        assertThat(limitInUse()).isEqualTo(20);
    }

    @Test
    void wrongRequestsAreRefused() throws Exception {
        mvc.perform(get("/api/rules")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/suggestions")).andExpect(status().isUnauthorized());
        decide(district, 999999, "{\"decision\":\"APPROVE\"}").andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value("NOT_FOUND"));
        dismiss(21, 22, 23);
        long id = suggestionId();
        decide(district, id, "{}").andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.fields[0]").value("decision"));
        decide(district, id, "{\"decision\":\"MAYBE\"}").andExpect(status().isUnprocessableEntity());
        read("/api/suggestions?decision=SOME").andExpect(status().isUnprocessableEntity());
    }

    @Test
    void rulesShowTheirHistoryForTheViewersAreasOnly() throws Exception {
        dismiss(21, 22, 23);
        flag(30, "CLOSED", null);
        flag(25, "NEW", null);
        flag(40, "NEW", null, "d2/b1/a1/"); // another district
        read("/api/rules").andExpect(status().isOk()).andExpect(jsonPath("$.rules_version").value(1))
                .andExpect(jsonPath("$.items.length()").value(7))
                .andExpect(jsonPath("$.items[0].rule_id").value("R-RATE-01"))
                .andExpect(jsonPath("$.items[0].threshold_param").value("max_events"))
                .andExpect(jsonPath("$.items[0].unit").value("deliveries in 10 min"))
                .andExpect(jsonPath("$.items[0].stats.flags").value(5))
                .andExpect(jsonPath("$.items[0].stats.open").value(1))
                .andExpect(jsonPath("$.items[0].stats.closed").value(1))
                .andExpect(jsonPath("$.items[0].stats.dismissed").value(3))
                .andExpect(jsonPath("$.items[0].stats.dismissal_rate").value(0.75))
                .andExpect(jsonPath("$.items[0].stats.dismiss_reasons." + STRICT).value(3))
                .andExpect(jsonPath("$.items[0].pending_suggestions").value(1))
                .andExpect(jsonPath("$.items[1].stats.dismissal_rate").isEmpty());
    }

    @Test
    void everyRuleHasAKnownLimit() {
        assertThat(rules.rules()).allSatisfy((Rule r) -> assertThat(LimitAdvisor.limitOf(r)).isPresent());
    }
}
