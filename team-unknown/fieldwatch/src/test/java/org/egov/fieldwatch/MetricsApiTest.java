package org.egov.fieldwatch;

import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.containsInAnyOrder;
import static org.mockito.Mockito.doReturn;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import org.egov.fieldwatch.checks.RuleBook;
import org.egov.fieldwatch.engine.CampaignDay;
import org.egov.fieldwatch.store.RuleStore;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;

/** Flags are inserted directly, with times chosen so every expected number can be counted by hand. */
@SpringBootTest
@AutoConfigureMockMvc
class MetricsApiTest {
    private static final OffsetDateTime RAISED = OffsetDateTime.parse("2026-01-15T06:00:00Z");
    private static final LocalDate DAY = LocalDate.parse("2026-01-15");
    private static final String RATE = "R-RATE-01", HOURS = "R-HOURS-01", SKIP = "R-SKIP-01";
    private static EmbeddedPostgres postgres;

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) throws IOException {
        postgres = EmbeddedPostgres.start();
        registry.add("spring.datasource.url", () -> postgres.getJdbcUrl("postgres", "postgres"));
        registry.add("fieldwatch.auth.users", TestUsers::all);
        registry.add("fieldwatch.tenant", () -> "aa");
        registry.add("fieldwatch.day", () -> ""); // a day in the shell would stop the clock, and then there are no medians
    }

    @Autowired MockMvc mvc;
    @Autowired RuleStore store;
    @Autowired RuleBook rules;
    @Autowired JdbcClient db;
    @MockitoSpyBean CampaignDay day;
    int count;
    String token;

    @BeforeEach
    void empty() throws Exception {
        db.sql("TRUNCATE outbox, flag_event, flag, assignment, rule_version").update();
        db.sql("INSERT INTO assignment VALUES ('s1','d1/b1/a1/',1,'s1@example.org'), ('s10','d1/b1/a10/',1,'s10@example.org'), ('d','d1/',2,'d@example.org')").update();
        store.seed(rules.rules());
        token = TestUsers.signIn(mvc, "d");
    }

    /** reviewed and closed are minutes after the flag was raised, or null when it never happened. */
    void flag(String rule, LocalDate day, String status, Integer reviewed, Integer closed) {
        flag(rule, day, status, reviewed, closed, "d1/b1/a1/");
    }

    void flag(String rule, LocalDate day, String status, Integer reviewed, Integer closed, String area) {
        long id = db.sql("""
                INSERT INTO flag (fingerprint, rule_id, rule_version, severity, campaign, worker_ref, area_path, day,
                                  measured, threshold, evidence, status, event_at, detected_at)
                VALUES (?, ?, (SELECT max(version) FROM rule_version WHERE rule_id = ?), 'high', 'c1', 'W-1', ?, ?, 21, 20, '{}', ?, ?, ?) RETURNING id""")
                .params("f" + count++, rule, rule, area, day, status, RAISED.minusMinutes(5), RAISED).query(Long.class).single();
        event(id, "RAISED", "NEW", 0);
        if (reviewed != null) {
            event(id, "START_REVIEW", "IN_REVIEW", reviewed);
            event(id, "CONTEXT_UPDATED", "IN_REVIEW", reviewed + 5); // must not count as a second review
        }
        if (closed != null) event(id, "CLOSE", "CLOSED", closed);
    }

    void event(long flag, String action, String to, int minutes) {
        db.sql("INSERT INTO flag_event (flag_id, actor, action, to_status, at) VALUES (?, 'test', ?, ?, ?)")
                .params(flag, action, to, RAISED.plusMinutes(minutes)).update();
    }

    ResultActions metrics(String query) throws Exception {
        return mvc.perform(get("/api/metrics" + query).header("Authorization", "Bearer " + token));
    }

    @Test
    void tenFlagsMatchAHandCount() throws Exception {
        flag(RATE, DAY, "CLOSED", 10, 60);
        flag(RATE, DAY, "CLOSED", 20, 120);
        flag(RATE, DAY, "CLOSED", 30, 180);
        flag(RATE, DAY, "CLOSED", 40, 240);
        flag(RATE, DAY, "CLOSED", 50, 600);
        flag(RATE, DAY, "DISMISSED", 60, null);
        flag(RATE, DAY, "DISMISSED", 70, null);
        flag(RATE, DAY, "DISMISSED", null, null); // dismissed without a review
        flag(RATE, DAY, "IN_REVIEW", 80, null);
        flag(RATE, DAY, "NEW", null, null);
        db.sql("UPDATE flag SET level = 2 WHERE status IN ('NEW', 'IN_REVIEW')").update();

        metrics("").andExpect(status().isOk()).andExpect(jsonPath("$.as_of").isString())
                .andExpect(jsonPath("$.current.flags_raised").value(10))
                .andExpect(jsonPath("$.current.open").value(2))
                .andExpect(jsonPath("$.current.confirmed").value(5))
                .andExpect(jsonPath("$.current.closed").value(5))
                .andExpect(jsonPath("$.current.dismissed").value(3))
                .andExpect(jsonPath("$.current.escalated").value(2))
                .andExpect(jsonPath("$.current.dismissal_rate").value(0.375)) // 3 of the 8 decided flags
                .andExpect(jsonPath("$.current.median_event_to_flag_min").value(5.0))
                .andExpect(jsonPath("$.current.median_flag_to_review_min").value(45.0)) // between 40 and 50
                .andExpect(jsonPath("$.current.median_flag_to_close_min").value(180.0))
                .andExpect(jsonPath("$.by_rule.length()").value(1))
                .andExpect(jsonPath("$.by_rule[0].rule_id").value(RATE))
                .andExpect(jsonPath("$.by_rule[0].title").value("Visits recorded faster than a person can make them"))
                .andExpect(jsonPath("$.by_rule[0].severity").value("high"))
                .andExpect(jsonPath("$.by_rule[0].flags").value(10))
                .andExpect(jsonPath("$.by_rule[0].dismissed").value(3))
                .andExpect(jsonPath("$.by_rule[0].dismissal_rate").value(0.375))
                .andExpect(jsonPath("$.by_rule[0].median_flag_to_close_min").value(180.0))
                .andExpect(jsonPath("$.by_area.length()").value(1))
                .andExpect(jsonPath("$.by_area[0].area_path").value("d1/b1/a1/"))
                .andExpect(jsonPath("$.by_area[0].escalated").value(2))
                .andExpect(jsonPath("$.by_area[0].dismissal_rate").value(0.375));
    }

    @Test
    void confirmedCountsFlagsThatAreNotClosedYet() throws Exception {
        flag(RATE, DAY, "VALIDATED", 10, null);
        flag(RATE, DAY, "ACTION", 10, null);
        flag(RATE, DAY, "DISMISSED", 10, null);
        metrics("").andExpect(jsonPath("$.current.confirmed").value(2)).andExpect(jsonPath("$.current.open").value(2))
                .andExpect(jsonPath("$.current.closed").value(0)).andExpect(jsonPath("$.current.dismissal_rate").value(0.333));
    }

    @Test
    void dismissalRateIgnoresUndecidedFlags() throws Exception {
        flag(RATE, DAY, "NEW", null, null);
        flag(RATE, DAY, "IN_REVIEW", 10, null);
        metrics("").andExpect(jsonPath("$.by_rule[0].flags").value(2)).andExpect(jsonPath("$.by_rule[0].dismissal_rate").isEmpty());
        flag(RATE, DAY, "DISMISSED", 10, null);
        flag(RATE, DAY, "CLOSED", 10, 20);
        metrics("").andExpect(jsonPath("$.by_rule[0].flags").value(4)).andExpect(jsonPath("$.by_rule[0].dismissal_rate").value(0.5));
    }

    ResultActions digit(String tenant, String rest) throws Exception {
        return mvc.perform(post("/fieldwatch/metrics/v1/_search?tenantId=" + tenant).contentType("application/json")
                .content(("{'RequestInfo':{'authToken':'" + token + "'}" + rest + "}").replace('\'', '"')));
    }

    @Test
    void theHcmStyleCallCountsTheSame() throws Exception {
        for (int i = 1; i <= 5; i++) flag(RATE, DAY, "CLOSED", 10 * i, 60 * i);
        flag(SKIP, DAY.plusDays(1), "NEW", null, null);
        digit("aa", "").andExpect(status().isOk()).andExpect(jsonPath("$.ResponseInfo.status").value("successful"))
                .andExpect(jsonPath("$.Metrics.asOf").isNumber()).andExpect(jsonPath("$.Metrics.current.flagsRaised").value(6))
                .andExpect(jsonPath("$.Metrics.current.medianFlagToCloseMin").value(180.0)).andExpect(jsonPath("$.Metrics.current.dismissalRate").value(0.0))
                .andExpect(jsonPath("$.Metrics.byRule[*].ruleId").value(contains(RATE, SKIP))).andExpect(jsonPath("$.Metrics.byRule[0].closed").value(5))
                .andExpect(jsonPath("$.Metrics.byArea[0].coverageGaps").value(1));
        digit("aa", ",'Metrics':{'fromDay':'2026-01-16'}").andExpect(jsonPath("$.Metrics.current.flagsRaised").value(1));
        digit("aa", ",'Metrics':{'fromDay':'2026-01-16','toDay':'2026-01-15'}").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.Errors[0].code").value("INVALID_ENTITY")).andExpect(jsonPath("$.Errors[0].params").value(contains("Metrics.fromDay", "Metrics.toDay")));
    }

    @Test
    void flagsOfAnotherStateAreNotCounted() throws Exception {
        flag(RATE, DAY, "NEW", null, null);
        flag(HOURS, DAY, "NEW", null, null);
        db.sql("UPDATE flag SET tenant = 'bb' WHERE rule_id = ?").param(HOURS).update();
        metrics("").andExpect(jsonPath("$.current.flags_raised").value(1));
    }

    @Test
    void aNewRuleVersionKeepsOneRowWithTheNewestTitle() throws Exception {
        store.seed(List.of(TestRules.real(RATE).toBuilder().version(99).title("New title").severity("medium").build()));
        flag(RATE, DAY, "NEW", null, null);
        metrics("").andExpect(jsonPath("$.by_rule.length()").value(1)).andExpect(jsonPath("$.by_rule[0].flags").value(1))
                .andExpect(jsonPath("$.by_rule[0].title").value("New title")).andExpect(jsonPath("$.by_rule[0].severity").value("medium"));
    }

    @Test
    void medianNeedsFiveFlagsAndRulesStaySeparate() throws Exception {
        for (int i = 1; i <= 4; i++) flag(HOURS, DAY, "CLOSED", i, i * 10);
        flag(HOURS, DAY, "NEW", null, null); // five raised, but only four have times
        for (int i = 1; i <= 5; i++) flag(RATE, DAY, "CLOSED", i, i * 10);
        metrics("").andExpect(jsonPath("$.current.flags_raised").value(10)).andExpect(jsonPath("$.by_rule.length()").value(2))
                .andExpect(jsonPath("$.by_rule[0].rule_id").value(HOURS)).andExpect(jsonPath("$.by_rule[0].flags").value(5))
                .andExpect(jsonPath("$.by_rule[0].median_flag_to_review_min").isEmpty())
                .andExpect(jsonPath("$.by_rule[0].median_flag_to_close_min").isEmpty())
                .andExpect(jsonPath("$.by_rule[1].rule_id").value(RATE))
                .andExpect(jsonPath("$.by_rule[1].median_flag_to_review_min").value(3.0))
                .andExpect(jsonPath("$.by_rule[1].median_flag_to_close_min").value(30.0));
    }

    @Test
    void whileTheClockStandsStillThereAreNoWaitingTimes() throws Exception {
        for (int i = 1; i <= 5; i++) flag(RATE, DAY, "CLOSED", i, i * 10);
        doReturn(true).when(day).standsStill();
        metrics("").andExpect(jsonPath("$.current.closed").value(5)).andExpect(jsonPath("$.current.median_event_to_flag_min").isEmpty())
                .andExpect(jsonPath("$.current.median_flag_to_review_min").isEmpty())
                .andExpect(jsonPath("$.by_rule[0].median_flag_to_close_min").isEmpty());
    }

    @Test
    void daysAreIncludedAtBothEnds() throws Exception {
        for (int i = -1; i <= 2; i++) flag(RATE, DAY.plusDays(i), "NEW", null, null);
        metrics("?from=2026-01-15&to=2026-01-16").andExpect(jsonPath("$.current.flags_raised").value(2));
        metrics("?from=2026-01-15").andExpect(jsonPath("$.current.flags_raised").value(3));
        metrics("?to=2026-01-15").andExpect(jsonPath("$.current.flags_raised").value(2));
        metrics("?from=2026-01-16&to=2026-01-15").andExpect(status().is(422)).andExpect(jsonPath("$.code").value("INVALID"));
        metrics("?from=yesterday").andExpect(status().is(422)).andExpect(jsonPath("$.fields[0]").value("from"));
    }

    @Test
    void noFlagsGivesZerosAndEmptyLists() throws Exception {
        metrics("").andExpect(status().isOk()).andExpect(jsonPath("$.current.flags_raised").value(0))
                .andExpect(jsonPath("$.current.dismissal_rate").isEmpty())
                .andExpect(jsonPath("$.current.median_flag_to_close_min").isEmpty())
                .andExpect(jsonPath("$.by_rule.length()").value(0)).andExpect(jsonPath("$.by_area.length()").value(0));
    }

    @Test
    void supervisorsSeeOnlyTheirOwnAreas() throws Exception {
        flag(RATE, DAY, "NEW", null, null, "d1/b1/a1/");
        flag(RATE, DAY, "DISMISSED", null, null, "d1/b1/a10/"); // a1 must not match a10
        flag(RATE, DAY, "NEW", null, null, "d2/b1/a1/");
        metrics("").andExpect(jsonPath("$.current.flags_raised").value(2)) // d supervises all of d1
                .andExpect(jsonPath("$.by_area[*].area_path", containsInAnyOrder("d1/b1/a1/", "d1/b1/a10/")));
        token = TestUsers.signIn(mvc, "s1");
        metrics("").andExpect(jsonPath("$.current.flags_raised").value(1)).andExpect(jsonPath("$.by_rule[0].flags").value(1))
                .andExpect(jsonPath("$.by_rule[0].dismissed").value(0))
                .andExpect(jsonPath("$.by_area[*].area_path", containsInAnyOrder("d1/b1/a1/")));
        token = TestUsers.signIn(mvc, "nobody");
        metrics("").andExpect(status().isOk()).andExpect(jsonPath("$.current.flags_raised").value(0))
                .andExpect(jsonPath("$.by_area.length()").value(0));
    }

    @Test
    void coverageGapsCountOnlyOpenFlagsOfThatRule() throws Exception {
        flag(SKIP, DAY, "NEW", null, null);
        flag(SKIP, DAY, "CLOSED", 10, 20);
        flag(RATE, DAY, "NEW", null, null);
        metrics("").andExpect(jsonPath("$.by_area[0].coverage_gaps").value(1)).andExpect(jsonPath("$.by_area[0].open").value(2));
    }

    @Test
    void needsSignInAndNamesNobody() throws Exception {
        mvc.perform(get("/api/metrics")).andExpect(status().isUnauthorized());
        flag(RATE, DAY, "NEW", null, null);
        metrics("").andExpect(jsonPath("$.keys()", containsInAnyOrder("as_of", "current", "by_rule", "by_area")))
                .andExpect(jsonPath("$.by_rule[0].keys()", containsInAnyOrder("rule_id", "title", "severity", "flags", "open",
                        "confirmed", "closed", "dismissed", "dismissal_rate", "median_flag_to_review_min", "median_flag_to_close_min")))
                .andExpect(jsonPath("$.by_area[0].keys()", containsInAnyOrder("area_path", "open", "confirmed", "closed", "dismissed",
                        "escalated", "dismissal_rate", "coverage_gaps", "median_flag_to_close_min")));
    }
}
