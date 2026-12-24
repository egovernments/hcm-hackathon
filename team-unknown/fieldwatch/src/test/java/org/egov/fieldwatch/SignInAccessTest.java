package org.egov.fieldwatch;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.util.List;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZoneOffset;
import org.egov.fieldwatch.checks.Finding;
import org.egov.fieldwatch.checks.Rule;
import org.egov.fieldwatch.checks.RuleBook;
import org.egov.fieldwatch.checks.signals.DeliveriesInWindowTest;
import org.egov.fieldwatch.checks.signals.WorkerDeliveries;
import org.egov.fieldwatch.store.FindingStore;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

@SpringBootTest
@AutoConfigureMockMvc
class SignInAccessTest {
    private static final Instant NOW = Instant.parse("2026-01-15T06:00:00Z");
    private static EmbeddedPostgres postgres;

    /** A clock the tests can move, for session expiry and lockouts. */
    static final class MovableClock extends Clock {
        private Instant now = Instant.parse("2026-12-22T10:00:00Z");

        void advance(Duration by) {
            now = now.plus(by);
        }

        @Override
        public ZoneOffset getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return now;
        }
    }

    @TestConfiguration
    static class Clocks {
        // Same qualifier as the real sign-in clock, and primary, so it replaces that one only.
        @Bean
        @Primary
        @Qualifier("authClock")
        MovableClock movableClock() {
            return new MovableClock();
        }
    }

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) throws IOException {
        postgres = EmbeddedPostgres.start();
        registry.add("spring.datasource.url", () -> postgres.getJdbcUrl("postgres", "postgres"));
        registry.add("fieldwatch.auth.users", TestUsers::all);
        registry.add("fieldwatch.auth.max-failures", () -> "3");
    }

    @Autowired MockMvc mvc;
    @Autowired FindingStore findings;
    @Autowired RuleBook rules;
    @Autowired JdbcClient db;
    @Autowired MovableClock clock;
    long id;

    @BeforeEach
    void oneFlagInA1() {
        db.sql("TRUNCATE outbox, flag_event, flag, assignment").update();
        // "nobody" can sign in but has no assignment, so sees nothing.
        db.sql("INSERT INTO assignment VALUES ('s1','d1/b1/a1/',1,'s1@example.org'), ('s10','d1/b1/a10/',1,'s10@example.org'), ('d','d1/',2,'d@example.org')").update();
        assertThat(findings.save(finding("W-1"), NOW)).isTrue();
        id = db.sql("SELECT id FROM flag").query(Long.class).single();
        clock.advance(Duration.ofDays(1)); // past any lockout left by an earlier test
    }

    Finding finding(String worker) {
        Rule rate = rules.rules().stream().filter(r -> r.id().equals("R-RATE-01")).findFirst().orElseThrow();
        return TestRules.run(new WorkerDeliveries(), rate, "c1", DeliveriesInWindowTest.deliveries(21, worker, DeliveriesInWindowTest.START),
                DeliveriesInWindowTest.START, LocalDate.of(2026, 1, 15), ZoneId.of("Asia/Kolkata")).get(0);
    }

    ResultActions login(String userId, String password) throws Exception {
        return mvc.perform(post("/api/login").contentType("application/json").content(TestUsers.body(userId, password)));
    }

    ResultActions as(String token, MockHttpServletRequestBuilder request) throws Exception {
        return mvc.perform(request.header("Authorization", "Bearer " + token));
    }

    @Test
    void signInReturnsATokenAndTheUsersAreas() throws Exception {
        login("d", TestUsers.PASSWORD).andExpect(status().isOk()).andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.user_id").value("d")).andExpect(jsonPath("$.areas[0]").value("d1/"))
                .andExpect(jsonPath("$.token").isNotEmpty()).andExpect(jsonPath("$.expires_at").isNotEmpty());
        String token = TestUsers.signIn(mvc, "s1");
        as(token, get("/api/me")).andExpect(jsonPath("$.user_id").value("s1")).andExpect(jsonPath("$.areas.length()").value(1));
    }

    @Test
    void wrongPasswordAndUnknownUserLookTheSame() throws Exception {
        login("d", "wrong").andExpect(status().isUnauthorized()).andExpect(jsonPath("$.code").value("SIGN_IN_FAILED"));
        login("ghost", TestUsers.PASSWORD).andExpect(status().isUnauthorized()).andExpect(jsonPath("$.code").value("SIGN_IN_FAILED"));
        login("d", "").andExpect(status().is(422));
        mvc.perform(post("/api/login").contentType("application/json").content("{\"user_id\":\"d\",\"password\":\"x\",\"role\":\"admin\"}"))
                .andExpect(status().is4xxClientError());
    }

    @Test
    void tooManyWrongPasswordsLockTheUserForAWhile() throws Exception {
        for (int i = 0; i < 3; i++) login("s10", "wrong").andExpect(status().isUnauthorized());
        login("s10", TestUsers.PASSWORD).andExpect(status().isTooManyRequests()).andExpect(jsonPath("$.code").value("TOO_MANY_ATTEMPTS"));
        login("s1", TestUsers.PASSWORD).andExpect(status().isOk()); // others are not affected
        clock.advance(Duration.ofMinutes(29));
        login("s10", TestUsers.PASSWORD).andExpect(status().isTooManyRequests());
        clock.advance(Duration.ofMinutes(2));
        login("s10", TestUsers.PASSWORD).andExpect(status().isOk());
    }

    @Test
    void badMissingExpiredAndClosedTokensAreRefused() throws Exception {
        mvc.perform(get("/api/flags")).andExpect(status().isUnauthorized()).andExpect(jsonPath("$.code").value("SIGN_IN"));
        as("made-up", get("/api/flags")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/flags").header("Authorization", "Basic abc")).andExpect(status().isUnauthorized());
        // An encoded path must not reach the flags without signing in.
        mvc.perform(get("/%61pi/flags")).andExpect(status().is4xxClientError());

        String token = TestUsers.signIn(mvc, "d");
        as(token, get("/api/flags")).andExpect(status().isOk());
        as(token, post("/api/logout")).andExpect(status().isNoContent());
        as(token, get("/api/flags")).andExpect(status().isUnauthorized());

        String expiring = TestUsers.signIn(mvc, "d");
        clock.advance(Duration.ofHours(12));
        as(expiring, get("/api/flags")).andExpect(status().isUnauthorized());
    }

    @Test
    void usersSeeOnlyFlagsInTheirAreas() throws Exception {
        String s1 = TestUsers.signIn(mvc, "s1");
        String s10 = TestUsers.signIn(mvc, "s10");
        String d = TestUsers.signIn(mvc, "d");
        String nobody = TestUsers.signIn(mvc, "nobody");

        as(s1, get("/api/flags")).andExpect(jsonPath("$.total").value(1));
        as(d, get("/api/flags/summary")).andExpect(jsonPath("$.open").value(0));
        db.sql("UPDATE flag SET level = 2").update();
        as(d, get("/api/flags")).andExpect(jsonPath("$.total").value(1));
        as(d, get("/api/flags/summary")).andExpect(jsonPath("$.open").value(1));
        // a10 is not inside a1, even though "d1/b1/a10/" starts with "d1/b1/a1".
        for (String outsider : new String[] {s10, nobody}) {
            as(outsider, get("/api/flags")).andExpect(jsonPath("$.total").value(0)).andExpect(jsonPath("$.items").isEmpty());
            as(outsider, get("/api/flags?area=d1/b1/a1/")).andExpect(jsonPath("$.total").value(0));
            as(outsider, get("/api/flags/summary")).andExpect(jsonPath("$.open").value(0)).andExpect(jsonPath("$.areas").isEmpty());
            as(outsider, get("/api/flags/" + id)).andExpect(status().isNotFound());
            as(outsider, get("/api/flags/" + id + "/activity")).andExpect(status().isNotFound());
            as(outsider, post("/api/flags/" + id + "/transition").contentType("application/json")
                    .content("{\"action\":\"START_REVIEW\",\"row_version\":1}")).andExpect(status().isNotFound());
            as(outsider, patch("/api/flags/" + id + "/context").contentType("application/json")
                    .content("{\"row_version\":1,\"context\":{\"finding\":\"x\"}}")).andExpect(status().isNotFound());
        }
        assertThat(db.sql("SELECT row_version FROM flag").query(Integer.class).single()).isEqualTo(1);
    }

    @Test
    void movesAreRecordedUnderTheSignedInUser() throws Exception {
        String s1 = TestUsers.signIn(mvc, "s1");
        as(s1, post("/api/flags/" + id + "/transition").contentType("application/json")
                .content("{\"action\":\"START_REVIEW\",\"row_version\":1}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.trail[1].actor").value("s1"));
    }

    @Test
    void linksAndOtherFlagsStayInsideTheUsersAreas() throws Exception {
        db.sql("UPDATE flag SET area_path = 'd2/b9/a9/' WHERE id = ?").param(id).update();
        assertThat(findings.save(finding("W-2"), NOW)).isTrue();
        long mine = db.sql("SELECT id FROM flag WHERE id <> ?").param(id).query(Long.class).single();
        String s1 = TestUsers.signIn(mvc, "s1");
        // The flag in d2 exists, but s1 cannot link to it or learn of it.
        as(s1, patch("/api/flags/" + mine + "/context").contentType("application/json")
                .content("{\"row_version\":1,\"context\":{\"linked_flag_ids\":[" + id + "]}}")).andExpect(status().is(422));
        as(s1, get("/api/flags/" + mine)).andExpect(status().isOk());
    }

    @Test
    void aFlagIsWithTheFieldSupervisorUntilItIsReportedAndReadOnlyAfterwards() throws Exception {
        String d = TestUsers.signIn(mvc, "d");
        String s1 = TestUsers.signIn(mvc, "s1");
        String start = "{\"action\":\"START_REVIEW\",\"row_version\":1}";

        // Level 1: for the district supervisor it is not there yet.
        as(d, get("/api/flags/" + id)).andExpect(status().isNotFound());
        as(d, get("/api/flags")).andExpect(jsonPath("$.total").value(0));
        as(d, post("/api/flags/" + id + "/transition").contentType("application/json").content(start)).andExpect(status().isNotFound());
        as(s1, get("/api/flags/" + id)).andExpect(jsonPath("$.allowed_actions[0]").value("START_REVIEW"));

        // Reported: both read it, and nobody can change it.
        db.sql("UPDATE flag SET level = 2 WHERE id = ?").param(id).update();
        for (String user : List.of(d, s1)) {
            as(user, get("/api/flags/" + id)).andExpect(status().isOk()).andExpect(jsonPath("$.allowed_actions").isEmpty());
            as(user, get("/api/flags")).andExpect(jsonPath("$.total").value(1));
            as(user, post("/api/flags/" + id + "/transition").contentType("application/json").content(start))
                    .andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("NOT_ESCALATED"));
            as(user, patch("/api/flags/" + id + "/context").contentType("application/json")
                    .content("{\"row_version\":1,\"context\":{\"finding\":\"x\"}}")).andExpect(status().isForbidden());
        }
        assertThat(db.sql("SELECT status || row_version FROM flag WHERE id = ?").param(id).query(String.class).single()).isEqualTo("NEW1");
    }
}
