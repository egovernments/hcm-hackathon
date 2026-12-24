package org.egov.fieldwatch;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.containsInAnyOrder;
import static org.hamcrest.Matchers.hasSize;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import org.egov.fieldwatch.checks.Finding;
import org.egov.fieldwatch.checks.Rule;
import org.egov.fieldwatch.checks.RuleBook;
import org.egov.fieldwatch.store.CaseStore;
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

/** Grouping flags into cases, and one decision for a case. All flags are made up. */
@SpringBootTest
@AutoConfigureMockMvc
class CaseApiTest {
    private static final Instant NOW = Instant.now().truncatedTo(ChronoUnit.MILLIS);
    private static final String A1 = "d1/b1/a1/", A2 = "d1/b1/a2/", RATE = "R-RATE-01", HOURS = "R-HOURS-01";

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) throws IOException {
        EmbeddedPostgres postgres = EmbeddedPostgres.start();
        registry.add("spring.datasource.url", () -> postgres.getJdbcUrl("postgres", "postgres"));
        registry.add("fieldwatch.auth.users", TestUsers::all);
        registry.add("fieldwatch.tenant", () -> "aa");
        registry.add("fieldwatch.cases.sample-from", () -> "6");
        registry.add("fieldwatch.cases.review", () -> "1d"); // a day more for grouped flags, as a programme can set it
    }

    @Autowired MockMvc mvc;
    @Autowired FindingStore findings;
    @Autowired CaseStore cases;
    @Autowired RuleBook rules;
    @Autowired JdbcClient db;
    String token;

    @BeforeEach
    void empty() throws Exception {
        db.sql("TRUNCATE outbox, flag_event, flag, assignment, flag_case, flag_case_item").update();
        db.sql("INSERT INTO assignment VALUES ('s1','d1/b1/a1/',1,'s1@example.org'), ('s10','d1/b1/a10/',1,'s10@example.org'), ('d','d1/',2,'d@example.org')").update();
        token = TestUsers.signIn(mvc, "s1");
    }

    long raise(String ruleId, String worker, String area, double measured) {
        Rule rule = rules.rules().stream().filter(r -> r.id().equals(ruleId)).findFirst().orElseThrow();
        assertThat(findings.save(new Finding(rule, "c1", worker, area, LocalDate.parse("2026-01-15"), BigDecimal.valueOf(measured), BigDecimal.valueOf(20),
                NOW, Map.of()), NOW)).isTrue();
        return db.sql("SELECT max(id) FROM flag").query(Long.class).single();
    }

    /** One case of this many workers in the area. Returns its number. */
    long areaCase(int workers, String area) {
        for (int i = 0; i < workers; i++) raise(RATE, "W-" + i, area, 25 + i);
        assertThat(cases.group(NOW)).isEqualTo(workers);
        return db.sql("SELECT max(id) FROM flag_case").query(Long.class).single();
    }

    ResultActions call(String path, String rest) throws Exception {
        return mvc.perform(post(path).contentType("application/json").content(("{'RequestInfo':{'authToken':'" + token + "'}," + rest + "}").replace('\'', '"')));
    }

    ResultActions search(String criteria) throws Exception {
        return call("/case/v1/_search?tenantId=aa&limit=50&offset=0", "'Case':{" + criteria + "}");
    }

    ResultActions decide(long id, List<Long> flags, String more, String workflow) throws Exception {
        String seen = flags.stream().map(f -> "{'id':" + f + ",'rowVersion':1}").collect(Collectors.joining(","));
        return call("/case/v1/_update?tenantId=aa", "'Case':{'id':" + id + ",'tenantId':'aa','flags':[" + seen + "]" + more + "}" + workflow);
    }

    List<Long> flagsOf(long id) {
        return db.sql("SELECT flag_id FROM flag_case_item WHERE case_id = ? ORDER BY 1").param(id).query(Long.class).list();
    }

    long count(String sql) {
        return db.sql(sql).query(Long.class).single();
    }

    static final String START = ",'workflow':{'action':'START_REVIEW'}";
    static final String DISMISS = ",'workflow':{'action':'DISMISS','reasonCode':'BULK_ENTRY','comments':'Entered together after the visits'}";

    @Test
    void flagsThatBelongTogetherBecomeOneLine() throws Exception {
        long id = areaCase(5, A1);
        long far = raise(RATE, "W-far", A1, 60); // three times the limit
        raise(RATE, "W-9", A1, 30);
        raise(HOURS, "W-9", A1, 30); // the first one joins the area case, so this one stays alone
        for (int i = 0; i < 3; i++) raise(HOURS, "W-few-" + i, A1, 30); // with the one before, 4 workers: one too few
        assertThat(cases.group(NOW)).isEqualTo(1);
        assertThat(cases.group(NOW)).isZero();
        search("").andExpect(status().isOk()).andExpect(jsonPath("$.TotalCount").value(6)).andExpect(jsonPath("$.Lanes", hasSize(3)))
                .andExpect(jsonPath("$.Cases[?(@.id)]", hasSize(1))).andExpect(jsonPath("$.Cases[?(@.kind == 'AREA')].openFlags").value(contains(6)))
                .andExpect(jsonPath("$.Cases[?(@.kind == 'AREA')].workers").value(contains(6))).andExpect(jsonPath("$.Cases[0].flags").doesNotExist())
                .andExpect(jsonPath("$.Cases[?(@.flagId == " + far + ")].lane").value(contains("DO_NOW")));
        search("'id':[" + id + "]").andExpect(jsonPath("$.Cases[0].flags", hasSize(6))).andExpect(jsonPath("$.Cases[0].sample", hasSize(5)))
                .andExpect(jsonPath("$.Cases[0].measuredMin").value(25)).andExpect(jsonPath("$.Cases[0].measuredMax").value(30))
                .andExpect(jsonPath("$.Cases[0].innocentReason").isNotEmpty())
                .andExpect(jsonPath("$.Cases[0].allowedActions").value(containsInAnyOrder("START_REVIEW", "DISMISS")));
    }

    @Test
    void severalChecksOnOneWorkerAreForNow() throws Exception {
        raise(RATE, "W-1", A1, 25);
        raise(HOURS, "W-1", A1, 26);
        assertThat(cases.group(NOW)).isEqualTo(2);
        search("'lane':['DO_NOW']").andExpect(jsonPath("$.TotalCount").value(1)).andExpect(jsonPath("$.Cases[0].kind").value("WORKER"))
                .andExpect(jsonPath("$.Cases[0].workerRef").value("W-1")).andExpect(jsonPath("$.Cases[0].ruleIds", hasSize(2)))
                .andExpect(jsonPath("$.Cases[0].threshold").doesNotExist());
        search("'lane':['CAN_WAIT']").andExpect(jsonPath("$.TotalCount").value(0)).andExpect(jsonPath("$.Lanes[0].flags").value(2));
    }

    @Test
    void aCaseCanGetADayAndAFarFlagKeepsItsOwnTime() {
        areaCase(5, A1);
        long far = raise(RATE, "W-far", A1, 60);
        assertThat(cases.group(NOW)).isZero();
        assertThat(count("SELECT count(*) FROM flag WHERE id <> " + far + " AND ack_due_at = detected_at + interval '1 day' AND close_due_at = detected_at + interval '2 days'"))
                .isEqualTo(5);
        assertThat(count("SELECT count(*) FROM flag WHERE id = " + far + " AND ack_due_at = detected_at + interval '30 seconds'")).isOne();
        assertThat(findings.escalate(NOW.plus(1, ChronoUnit.HOURS))).isOne();
        assertThat(findings.escalate(NOW.plus(25, ChronoUnit.HOURS))).isEqualTo(5);
    }

    /** What supervisors dismissed before goes under its own heading. */
    @Test
    void similarFlagsThatWereOftenDismissedAreAQuickCheck() throws Exception {
        for (int i = 0; i < 6; i++) raise(RATE, "W-old-" + i, A2, 27);
        db.sql("UPDATE flag SET status = 'DISMISSED'").update();
        areaCase(5, A1);
        search("").andExpect(jsonPath("$.Cases[0].lane").value("QUICK_CHECK")).andExpect(jsonPath("$.Lanes[1].flags").value(5));
    }

    @Test
    void oneDecisionIsRecordedOnEveryFlag() throws Exception {
        long id = areaCase(5, A1);
        List<Long> flags = flagsOf(id);
        decide(id, flags, "", START).andExpect(status().isAccepted()).andExpect(jsonPath("$.Decided", hasSize(5))).andExpect(jsonPath("$.Skipped").isEmpty())
                .andExpect(jsonPath("$.Case.status").value("IN_REVIEW"));
        assertThat(count("SELECT count(*) FROM flag_event WHERE action = 'START_REVIEW' AND actor = 's1' AND case_id = " + id)).isEqualTo(5);
        call("/flag/v1/_search?tenantId=aa&limit=1&offset=0", "'Flag':{'id':[" + flags.get(0) + "]}")
                .andExpect(jsonPath("$.Flags[0].trail[1].caseId").value(id)).andExpect(jsonPath("$.Flags[0].trail[0].caseId").doesNotExist());
        raise(RATE, "W-late", A1, 25);
        assertThat(cases.group(NOW)).as("no flag joins after the first decision").isZero();
    }

    @Test
    void aChangedFlagIsSkippedAndAnUnseenOneIsLeftAlone() throws Exception {
        long id = areaCase(6, A1);
        List<Long> flags = flagsOf(id);
        db.sql("UPDATE flag SET row_version = 2 WHERE id = ?").param(flags.get(0)).update();
        long elsewhere = raise(RATE, "W-x", A2, 25);
        decide(id, List.of(flags.get(0), flags.get(1), elsewhere), ",'takeOut':[" + flags.get(2) + "]", DISMISS).andExpect(status().isAccepted())
                .andExpect(jsonPath("$.Decided").value(contains(flags.get(1).intValue()))).andExpect(jsonPath("$.TakenOut").value(contains(flags.get(2).intValue())))
                .andExpect(jsonPath("$.Skipped[*].reason").value(contains("CHANGED", "NOT_IN_CASE"))).andExpect(jsonPath("$.Case.openFlags").value(4));
        assertThat(count("SELECT count(*) FROM flag WHERE status = 'DISMISSED'")).isOne();
        assertThat(cases.group(NOW)).as("a flag that was taken out stays alone").isZero();
        search("").andExpect(jsonPath("$.Cases[?(@.flagId == " + flags.get(2) + ")]", hasSize(1)));
    }

    /** A reported flag stays in its case, but only the others can be decided, and what can be decided comes first. */
    @Test
    void aReportedFlagInACaseIsReadOnly() throws Exception {
        long id = areaCase(5, A1);
        List<Long> flags = flagsOf(id);
        long alone = raise(HOURS, "W-alone", A1, 30);
        db.sql("UPDATE flag SET level = 2, ack_due_at = detected_at WHERE id IN (:ids)").param("ids", List.of(flags.get(0), alone)).update();
        search("").andExpect(jsonPath("$.Cases[0].id").value(id)).andExpect(jsonPath("$.Cases[0].canAct").value(true))
                .andExpect(jsonPath("$.Cases[0].ackDueAt").value(NOW.plus(1, ChronoUnit.DAYS).toEpochMilli())).andExpect(jsonPath("$.Cases[1].canAct").value(false));
        decide(id, flags, "", START).andExpect(jsonPath("$.Decided", hasSize(4))).andExpect(jsonPath("$.Skipped[0].id").value(flags.get(0)))
                .andExpect(jsonPath("$.Skipped[0].reason").value("NOT_ESCALATED"));
    }

    /** Nothing is half done: a missing reason or note leaves every flag as it was. */
    @Test
    void aWrongDecisionChangesNothing() throws Exception {
        long id = areaCase(6, A1);
        List<Long> flags = flagsOf(id);
        decide(id, flags, "", DISMISS).andExpect(status().isBadRequest()).andExpect(jsonPath("$.Errors[0].params").value(contains("Case.sampleChecked")));
        decide(id, flags, ",'sampleChecked':true", ",'workflow':{'action':'DISMISS','comments':'Entered late'}").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.Errors[0].code").value("MISSING_FIELD")).andExpect(jsonPath("$.Errors[0].params").value(contains("workflow.reasonCode")));
        decide(id, flags, ",'takeOut':[" + flags.get(0) + "],'context':{'made_up':1}", START).andExpect(jsonPath("$.Errors[0].code").value("INVALID_ENTITY"));
        decide(id, List.of(), "", START).andExpect(jsonPath("$.Errors[0].params").value(contains("Case.flags")));
        call("/case/v1/_update?tenantId=aa", "'Case':{'tenantId':'aa'}").andExpect(jsonPath("$.Errors[0].params").value(contains("Case.id")));
        assertThat(count("SELECT count(*) FROM flag WHERE status <> 'NEW' OR row_version <> 1")).isZero();
        assertThat(count("SELECT count(*) FROM flag_case_item WHERE taken_out_at IS NOT NULL")).isZero();
        decide(id, flags, ",'sampleChecked':true", DISMISS).andExpect(status().isAccepted()).andExpect(jsonPath("$.Case.status").value("FINISHED"));
        search("").andExpect(jsonPath("$.TotalCount").value(0));
    }

    @Test
    void othersNeitherSeeNorDecide() throws Exception {
        long id = areaCase(5, A1);
        List<Long> flags = flagsOf(id);
        token = TestUsers.signIn(mvc, "d"); // looks after the area, but nothing was reported
        search("").andExpect(jsonPath("$.TotalCount").value(0));
        decide(id, flags, "", START).andExpect(status().isBadRequest()).andExpect(jsonPath("$.Errors[0].code").value("NON_EXISTENT_ENTITY"));
        db.sql("UPDATE flag SET level = 2 WHERE id = ?").param(flags.get(3)).update();
        search("").andExpect(jsonPath("$.Cases[0].openFlags").value(1)).andExpect(jsonPath("$.Cases[0].escalated").value(true))
                .andExpect(jsonPath("$.Cases[0].canAct").value(false)).andExpect(jsonPath("$.Cases[0].allowedActions").isEmpty());
        decide(id, flags, ",'takeOut':[" + flags.get(3) + "]", START).andExpect(jsonPath("$.Decided").isEmpty()).andExpect(jsonPath("$.TakenOut").isEmpty())
                .andExpect(jsonPath("$.Skipped[0].reason").value("NOT_ESCALATED"));
        token = TestUsers.signIn(mvc, "s10");
        search("").andExpect(jsonPath("$.TotalCount").value(0));
        search("'id':[" + id + "]").andExpect(jsonPath("$.Cases").isEmpty());
        decide(id, flags, "", START).andExpect(status().isBadRequest()).andExpect(jsonPath("$.Errors[0].code").value("NON_EXISTENT_ENTITY"));
        token = TestUsers.signIn(mvc, "s1");
        db.sql("UPDATE flag SET tenant = 'bb'").update();
        search("").andExpect(jsonPath("$.TotalCount").value(0));
        decide(id, flags, "", START).andExpect(jsonPath("$.Errors[0].code").value("NON_EXISTENT_ENTITY"));
    }
}
