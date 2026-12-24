package org.egov.fieldwatch;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.hasItems;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.egov.fieldwatch.checks.Delivery;
import org.egov.fieldwatch.checks.Finding;
import org.egov.fieldwatch.checks.Rule;
import org.egov.fieldwatch.checks.RuleBook;
import org.egov.fieldwatch.checks.RuleVersion;
import org.egov.fieldwatch.checks.RuleVersion.ProposedBy;
import org.egov.fieldwatch.checks.RuleVersion.Status;
import org.egov.fieldwatch.engine.CampaignDay;
import org.egov.fieldwatch.store.FindingStore;
import org.egov.fieldwatch.store.RuleStore;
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
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;

/** Changing a rule while the engine runs: draft, preview, approve, pause, reject. */
@SpringBootTest
@AutoConfigureMockMvc
class RuleApiTest {
    private static final String RATE = "R-RATE-01";
    private static final int VERSION = TestRules.real(RATE).version();
    private static final Instant NOW = Instant.parse("2026-01-15T10:00:00Z");

    @DynamicPropertySource
    static void settings(DynamicPropertyRegistry registry) throws IOException {
        EmbeddedPostgres postgres = EmbeddedPostgres.start();
        registry.add("spring.datasource.url", () -> postgres.getJdbcUrl("postgres", "postgres"));
        registry.add("fieldwatch.auth.users", TestUsers::all);
        registry.add("fieldwatch.tenant", () -> "aa");
        registry.add("fieldwatch.campaign", () -> "c1");
        registry.add("fieldwatch.day", () -> "2026-01-15");
        registry.add("fieldwatch.replay-speed", () -> "0");
    }

    @Autowired MockMvc mvc;
    @Autowired RuleBook rules;
    @Autowired RuleStore store;
    @Autowired FindingStore findings;
    @Autowired CampaignDay day;
    @Autowired JdbcClient db;
    String token;

    @BeforeEach
    void theRulesOfTheFile() throws Exception {
        db.sql("TRUNCATE outbox, flag_event, flag, assignment, rule_version").update();
        db.sql("INSERT INTO assignment VALUES ('s1','d1/b1/a1/',1,'s1@example.org'), ('s10','d1/',3,'s10@example.org'), ('d','d1/',2,'d@example.org')").update();
        store.seed(rules.rules());
        token = TestUsers.signIn(mvc, "s10"); // the campaign manager here
    }

    /** rest: the part after RequestInfo, with single quotes. */
    ResultActions call(String path, String rest) throws Exception {
        String body = "{'RequestInfo':{'apiId':'fieldwatch','authToken':'" + token + "'}" + (rest.isEmpty() ? "" : "," + rest) + "}";
        return mvc.perform(post(path + "?tenantId=aa").contentType("application/json").content(body.replace('\'', '"')));
    }

    static String rate(int limit, int window, String rest) {
        return "'Rule':{'id':'R-RATE-01','tenantId':'aa','signal':'worker_deliveries','params':{'window_minutes':" + window + "},"
                + "'when':[{'metric':'deliveries_in_window','op':'GT','limit':" + limit + "}],'severity':'high','title':'Too fast',"
                + "'explanation':'{measured} in {window_minutes} minutes, more than {threshold}.','innocentReason':'Entered later.'" + rest + "}";
    }

    ResultActions draft(int limit, int basedOn) throws Exception {
        return call("/rule/v1/_create", rate(limit, 10, ",'reason':'Too many false alarms','basedOnVersion':" + basedOn));
    }

    ResultActions decide(int version, String action) throws Exception {
        return call("/rule/v1/_update", "'Rule':{'id':'R-RATE-01','version':" + version + "},'workflow':{'action':'" + action + "','comments':'Agreed'}");
    }

    private static Finding flag(Rule rule, String worker, int measured, int limit) {
        return new Finding(rule, "c1", worker, "d1/b1/a1/", LocalDate.of(2026, 1, 15), BigDecimal.valueOf(measured), BigDecimal.valueOf(limit), NOW, Map.of());
    }

    static void fails(ResultActions answer, int status, String code) throws Exception {
        answer.andExpect(status().is(status)).andExpect(jsonPath("$.Errors[0].code").value(code));
    }

    private int limitThatRuns() {
        return rules.enabled().stream().filter(r -> r.id().equals(RATE)).findFirst().orElseThrow().when().get(0).limit().intValue();
    }

    @Test
    void theRulesOfTheFileAreTheStart() throws Exception {
        assertThat(rules.enabled()).containsExactlyInAnyOrderElementsOf(rules.rules().stream().filter(r -> r.enabled()).toList());
        call("/rule/v1/_search", "").andExpect(status().isOk()).andExpect(jsonPath("$.TotalCount").value(rules.rules().size()));
        call("/rule/v1/_search", "'Rule':{'id':['R-RATE-01']}").andExpect(jsonPath("$.Rules[0].status").value("ACTIVE"))
                .andExpect(jsonPath("$.Rules[0].tenantId").value("aa")).andExpect(jsonPath("$.Rules[0].proposedBy").value("PERSON"))
                .andExpect(jsonPath("$.Rules[0].when[0].metric").value("deliveries_in_window")).andExpect(jsonPath("$.Rules[0].when[0].op").value("GT"))
                .andExpect(jsonPath("$.Rules[0].params.window_minutes").value(10)).andExpect(jsonPath("$.Rules[0].auditDetails.createdBy").value("engine"));
    }

    @Test
    void aDraftRunsOnlyAfterItIsApproved() throws Exception {
        int before = limitThatRuns();
        draft(35, VERSION).andExpect(status().isAccepted()).andExpect(jsonPath("$.Rule.version").value(VERSION + 1))
                .andExpect(jsonPath("$.Rule.status").value("DRAFT")).andExpect(jsonPath("$.Rule.auditDetails.createdBy").value("s10"));
        assertThat(limitThatRuns()).isEqualTo(before);
        call("/rule/v1/_search", "'Rule':{'status':['DRAFT']}").andExpect(jsonPath("$.TotalCount").value(1))
                .andExpect(jsonPath("$.Rules[0].reason").value("Too many false alarms")).andExpect(jsonPath("$.Rules[0].basedOnVersion").value(VERSION));

        decide(VERSION + 1, "ACTIVATE").andExpect(status().isAccepted()).andExpect(jsonPath("$.Rule.status").value("ACTIVE"))
                .andExpect(jsonPath("$.Rule.decisionComments").value("Agreed"));
        assertThat(limitThatRuns()).isEqualTo(35);
        call("/rule/v1/_search", "'Rule':{'id':['R-RATE-01'],'includeHistory':true}")
                .andExpect(jsonPath("$.Rules[*].version").value(contains(VERSION + 1, VERSION)))
                .andExpect(jsonPath("$.Rules[*].status").value(contains("ACTIVE", "ACTIVE")));
        call("/rule/v1/_search", "'Rule':{'id':['R-RATE-01']}").andExpect(jsonPath("$.TotalCount").value(1))
                .andExpect(jsonPath("$.Rules[0].version").value(VERSION + 1));
        store.seed(rules.rules()); // the next start of the engine
        assertThat(limitThatRuns()).isEqualTo(35);
        // The default stays as it was, for every other campaign.
        assertThat(db.sql("SELECT status FROM rule_version WHERE rule_id = 'R-RATE-01' AND version = ?").param(VERSION).query(String.class).single())
                .isEqualTo("ACTIVE");
        assertThat(db.sql("SELECT campaign FROM rule_version WHERE rule_id = 'R-RATE-01' AND version = ?").param(VERSION + 1).query(String.class).single())
                .isNotEmpty();
    }

    @Test
    void onlyAFlagThatNobodyOpenedFollowsANewVersion() {
        Rule old = TestRules.real(RATE), stricter = TestRules.withLimit(old, "deliveries_in_window", 10).toBuilder().version(VERSION + 1).build();
        for (String worker : List.of("W-1", "W-2")) findings.save(flag(old, worker, 25, 20), NOW);
        db.sql("UPDATE flag SET status = 'IN_REVIEW' WHERE worker_ref = 'W-2'").update();
        store.seed(List.of(stricter));
        for (String worker : List.of("W-1", "W-2")) assertThat(findings.save(flag(stricter, worker, 26, 10), NOW)).isFalse();
        assertThat(db.sql("SELECT concat_ws(' ', worker_ref, rule_version, measured, threshold) FROM flag ORDER BY 1").query(String.class).list())
                .containsExactly("W-1 " + (VERSION + 1) + " 26 10", "W-2 " + VERSION + " 25 20");
        findings.save(flag(old, "W-1", 25, 20), NOW); // an engine that still runs the old version
        assertThat(db.sql("SELECT threshold FROM flag WHERE worker_ref = 'W-1'").query(Integer.class).single()).isEqualTo(10);
    }

    @Test
    void aPausedRuleStopsAndCanRunAgain() throws Exception {
        // A default is not changed: this campaign gets a copy that is switched off, and the default runs on for other campaigns.
        decide(VERSION, "PAUSE").andExpect(jsonPath("$.Rule.status").value("PAUSED")).andExpect(jsonPath("$.Rule.version").value(VERSION + 1))
                .andExpect(jsonPath("$.Rule.basedOnVersion").value(VERSION));
        assertThat(rules.enabled()).noneMatch(r -> r.id().equals(RATE));
        fails(decide(VERSION, "PAUSE"), 400, "MOVE_NOT_ALLOWED");
        fails(decide(VERSION + 1, "PAUSE"), 400, "MOVE_NOT_ALLOWED");
        decide(VERSION + 1, "ACTIVATE").andExpect(jsonPath("$.Rule.status").value("ACTIVE"));
        assertThat(rules.enabled()).anyMatch(r -> r.id().equals(RATE));
        assertThat(db.sql("SELECT status FROM rule_version WHERE rule_id = 'R-RATE-01' AND version = ?").param(VERSION).query(String.class).single())
                .isEqualTo("ACTIVE");
    }

    @Test
    void aRejectedDraftStaysInTheHistory() throws Exception {
        draft(35, VERSION);
        decide(VERSION + 1, "REJECT").andExpect(jsonPath("$.Rule.status").value("REJECTED"));
        fails(decide(VERSION + 1, "ACTIVATE"), 400, "MOVE_NOT_ALLOWED");
        draft(36, VERSION).andExpect(jsonPath("$.Rule.version").value(VERSION + 2));
    }

    @Test
    void aDraftOfAnOlderVersionCannotUndoANewerOne() throws Exception {
        draft(35, VERSION);
        draft(50, VERSION);
        decide(VERSION + 1, "ACTIVATE").andExpect(status().isAccepted());
        fails(decide(VERSION + 2, "ACTIVATE"), 400, "MISMATCHED_ROW_VERSION");
        fails(draft(60, VERSION), 400, "MISMATCHED_ROW_VERSION");
        assertThat(limitThatRuns()).isEqualTo(35);
    }

    @Test
    void aNewRuleOnAKnownSignalNeedsNoCode() throws Exception {
        String rule = rate(200, 10, ",'reason':'Whole day'").replace("R-RATE-01", "R-DAY-01").replace("deliveries_in_window", "deliveries");
        call("/rule/v1/_create", rule).andExpect(status().isAccepted()).andExpect(jsonPath("$.Rule.version").value(1));
        call("/rule/v1/_create", rule).andExpect(status().isAccepted()).andExpect(jsonPath("$.Rule.version").value(2));
        String update = "'Rule':{'id':'R-DAY-01','version':%d},'workflow':{'action':'ACTIVATE','comments':'Yes'}";
        call("/rule/v1/_update", update.formatted(1)).andExpect(status().isAccepted());
        fails(call("/rule/v1/_update", update.formatted(2)), 400, "MISMATCHED_ROW_VERSION");
        assertThat(rules.enabled()).anyMatch(r -> r.id().equals("R-DAY-01"));
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {"'limit':35 | 'limit':0 | INVALID_RULE", "'limit':35 | 'limit':5000 | INVALID_RULE",
            "window_minutes':10 | window_minutes':0 | INVALID_RULE", "deliveries_in_window | magic | INVALID_RULE",
            "worker_deliveries | worker_syncs | INVALID_RULE", "{measured} | {name} | INVALID_RULE", "'GT' | 'EQ' | INVALID_ENTITY",
            ",'reason':'x' | '' | MISSING_FIELD", ",'basedOnVersion':3 | '' | MISSING_FIELD", "'tenantId':'aa' | 'tenantId':'bb' | TENANT_ID_INVALID"})
    void aRuleThatCannotRunIsNotSaved(String from, String to, String code) throws Exception {
        String good = rate(35, 10, ",'reason':'x','basedOnVersion':3").replace("'basedOnVersion':3", "'basedOnVersion':" + VERSION);
        String change = from.replace("'basedOnVersion':3", "'basedOnVersion':" + VERSION);
        assertThat(good).contains(change);
        fails(call("/rule/v1/_create", good.replace(change, to == null ? "" : to)), 400, code);
        assertThat(store.all()).noneMatch(v -> v.status() == Status.DRAFT);
    }

    @Test
    void decidingNeedsAReasonAndAnExistingVersion() throws Exception {
        fails(decide(99, "ACTIVATE"), 400, "NON_EXISTENT_ENTITY");
        fails(call("/rule/v1/_update", "'Rule':{'id':'R-RATE-01','version':" + VERSION + "},'workflow':{'action':'PAUSE'}"), 400, "MISSING_FIELD");
        fails(call("/rule/v1/_update", "'Rule':{'id':'R-RATE-01'},'workflow':{'action':'PAUSE','comments':'x'}"), 400, "MISSING_FIELD");
        fails(decide(VERSION, "DELETE"), 400, "INVALID_ENTITY");
        store.seed(List.of(TestRules.real(RATE).toBuilder().id("R-NEXT-01").version(1).signal("not_built_yet").enabled(false).build()));
        call("/rule/v1/_search", "'Rule':{'id':['R-NEXT-01']}").andExpect(jsonPath("$.Rules[0].status").value("PAUSED"));
        fails(call("/rule/v1/_update", "'Rule':{'id':'R-NEXT-01','version':1},'workflow':{'action':'ACTIVATE','comments':'x'}"), 400, "INVALID_RULE");
    }

    @Test
    void onlyTheCampaignManagerChangesRules() throws Exception {
        for (String user : List.of("s1", "d")) {
            token = TestUsers.signIn(mvc, user);
            call("/rule/v1/_search", "").andExpect(status().isOk());
            call("/signal/v1/_search", "").andExpect(status().isOk());
            fails(draft(35, VERSION), 403, "NOT_AUTHORIZED");
            fails(decide(VERSION, "PAUSE"), 403, "NOT_AUTHORIZED");
            fails(call("/rule/v1/_preview", rate(35, 10, "")), 403, "NOT_AUTHORIZED");
        }
    }

    @Test
    void theSignalsTellWhatCanBeSet() throws Exception {
        String rate = "$.Signals[?(@.code=='worker_deliveries')]";
        call("/signal/v1/_search", "").andExpect(status().isOk())
                .andExpect(jsonPath("$.Signals[*].code").value(hasItems("worker_deliveries", "child_results", "age_changes")))
                .andExpect(jsonPath(rate + ".params[0].name").value("window_minutes")).andExpect(jsonPath(rate + ".params[0].default").value(10))
                .andExpect(jsonPath(rate + ".params[0].type").value("INTEGER")).andExpect(jsonPath(rate + ".params[0].max").value(240))
                .andExpect(jsonPath(rate + ".metrics[*].name").value(hasItems("deliveries_in_window", "deliveries")));
    }

    /** Three workers with 21, 30 and 41 deliveries within ten minutes. */
    private List<Delivery> threeBusyWorkers() {
        List<Delivery> rows = new ArrayList<>();
        int[] counts = {21, 30, 41};
        for (int w = 0; w < counts.length; w++) {
            for (int i = 0; i < counts[w]; i++) {
                Instant at = Instant.parse("2026-01-15T06:00:00Z").plusSeconds(i * 10L);
                rows.add(new Delivery("W-" + w, "d1/b1/a1/", at, at.plusSeconds(60)));
            }
        }
        return rows;
    }

    @Test
    void aPreviewSaysWhatWouldChangeAndSavesNothing() throws Exception {
        ReflectionTestUtils.setField(day, "loaded", null);
        fails(call("/rule/v1/_preview", rate(25, 10, "")), 503, "NOT_READY");
        ReflectionTestUtils.invokeMethod(day, "load", threeBusyWorkers(), Instant.EPOCH);
        for (Finding f : rules.run(TestRules.real(RATE), day.context(day.now()))) findings.save(f, day.now());
        db.sql("UPDATE flag SET status = 'VALIDATED' WHERE worker_ref = 'W-0'").update();
        db.sql("UPDATE flag SET status = 'DISMISSED' WHERE worker_ref = 'W-1'").update();
        call("/rule/v1/_preview", rate(35, 10, "")).andExpect(status().isOk()).andExpect(jsonPath("$.Preview.flagsNow").value(3))
                .andExpect(jsonPath("$.Preview.flagsWithThisRule").value(1)).andExpect(jsonPath("$.Preview.noLongerFlagged").value(2))
                .andExpect(jsonPath("$.Preview.newlyFlagged").value(0)).andExpect(jsonPath("$.Preview.confirmedThatWouldBeLost").value(1))
                .andExpect(jsonPath("$.Preview.dismissedThatWouldGo").value(1));
        assertThat(db.sql("SELECT count(*) FROM flag").query(Integer.class).single()).isEqualTo(3);
        assertThat(store.all()).noneMatch(v -> v.status() == Status.DRAFT);
        fails(call("/rule/v1/_preview", rate(0, 10, "")), 400, "INVALID_RULE");
    }

    @Test
    void whatTheAiSuggestsWaitsForAPerson() {
        RuleVersion saved = store.addDraft(RuleVersion.builder().rule(TestRules.withLimit(TestRules.real(RATE), "deliveries_in_window", 30))
                .proposedBy(ProposedBy.AI).basedOn(VERSION).reason("Many were dismissed").createdBy("ai").build());
        assertThat(saved.status()).isEqualTo(Status.DRAFT);
        assertThat(saved.proposedBy()).isEqualTo(ProposedBy.AI);
        assertThat(limitThatRuns()).isNotEqualTo(30);
    }

    @ParameterizedTest
    @ValueSource(strings = {"DELETE FROM rule_version", "UPDATE rule_version SET body = '{}'", "UPDATE rule_version SET version = version + 100"})
    void theDatabaseKeepsEveryVersion(String change) {
        assertThatThrownBy(() -> db.sql(change).update()).hasStackTraceContaining("rule version");
    }
}
