package org.egov.fieldwatch;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.stream.StreamSupport;
import org.awaitility.Awaitility;
import org.egov.fieldwatch.api.RuleService;
import org.egov.fieldwatch.checks.RuleVersion.ProposedBy;
import org.egov.fieldwatch.engine.AnalysisRunner;
import org.egov.fieldwatch.engine.CampaignDay;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestMethodOrder;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.config.AutowireCapableBeanFactory;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;

/**
 * One campaign day, 15 January, that a campaign manager analyses again and again while the workers' phones send their records.
 * Two rules run: one judges while the records arrive (visits outside 9 to 17), the other waits until the day is over (stock).
 */
@SpringBootTest(properties = {"fieldwatch.analysis.on-demand=true", "fieldwatch.tenant=aa", "fieldwatch.campaign=CMP-1", "fieldwatch.day=2026-01-15",
    "fieldwatch.timezone=Asia/Kolkata", "fieldwatch.area-levels=three,four,five", "fieldwatch.salt=made-up-salt-for-tests",
    "fieldwatch.tuning.hcm.rest-after-failure=50ms", "fieldwatch.run-every-ms=3600000"})
@AutoConfigureMockMvc
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class AnalysisTest {
    private static final ZoneId ZONE = ZoneId.of("Asia/Kolkata");
    private static EmbeddedPostgres theirs;
    private static JdbcClient hcm;

    @DynamicPropertySource
    static void databases(DynamicPropertyRegistry registry) throws IOException {
        EmbeddedPostgres ours = EmbeddedPostgres.start();
        theirs = EmbeddedPostgres.start();
        hcm = JdbcClient.create(theirs.getPostgresDatabase());
        hcm.sql("""
                CREATE TABLE boundary_relationship (tenantid text, hierarchytype text, code text, ancestralmaterializedpath text);
                CREATE SCHEMA aa;
                CREATE TABLE aa.eg_cm_campaign_details (tenantid text, campaignnumber text, projectid text, hierarchytype text, campaignname text,
                    startdate bigint, enddate bigint);
                CREATE TABLE aa.project (id text, tenantid text, projecthierarchy text, additionaldetails jsonb);
                CREATE TABLE aa.project_address (projectid text, boundary text);
                CREATE TABLE aa.stock (id text, tenantid text, productvariantid text, quantity bigint, referenceid text, referenceidtype text,
                    transactiontype text, sendertype text, senderid text, receivertype text, receiverid text, additionaldetails jsonb, createdtime bigint,
                    isdeleted boolean, lastmodifiedtime bigint, waybillnumber text, clientreferenceid text);
                CREATE TABLE aa.project_task (id text, tenantid text, projectid text, status text, clientcreatedby text, createdby text,
                    projectbeneficiaryclientreferenceid text, clientcreatedtime bigint, createdtime bigint, additionaldetails jsonb, isdeleted boolean);
                CREATE TABLE aa.task_resource (id text, tenantid text, taskid text, productvariantid text, quantity double precision,
                    isdelivered boolean, createdtime bigint, isdeleted boolean, createdby text);
                INSERT INTO boundary_relationship VALUES ('aa', 'ADMIN', 'v1', 'c|s1|d1|b1'), ('aa', 'ADMIN', 'v2', 'c|s1|d1|b1');
                INSERT INTO aa.eg_cm_campaign_details VALUES ('aa', 'CMP-1', 'root', 'ADMIN', 'Malaria round 1'), ('aa', 'CMP-2', 'root2', 'ADMIN', 'Other');
                INSERT INTO aa.project VALUES ('root', 'aa', NULL), ('v1', 'aa', 'root.v1'), ('v2', 'aa', 'root.v2'), ('other', 'aa', 'root2.other');
                INSERT INTO aa.project_address VALUES ('v1', 'v1'), ('v2', 'v2'), ('other', 'v1');
                """).update();
        hcm.sql("UPDATE aa.eg_cm_campaign_details SET startdate = ?, enddate = ?").params(ms("2026-01-14T00:00"), ms("2026-01-16T23:59:59")).update();
        registry.add("spring.datasource.url", () -> ours.getJdbcUrl("postgres", "postgres"));
        registry.add("fieldwatch.database-url", () -> "postgresql://postgres:postgres@localhost:" + theirs.getPort() + "/postgres");
        registry.add("fieldwatch.auth.users", () -> String.join(",", List.of("cm", "s1").stream().map(u -> u + ":" + TestUsers.hash()).toList()));
    }

    @AfterAll
    static void stop() throws IOException {
        theirs.close();
    }

    @Autowired MockMvc mvc;
    @Autowired JdbcClient db;
    @Autowired AnalysisRunner runner;
    @Autowired CampaignDay day;
    @Autowired AutowireCapableBeanFactory app;
    @Autowired RuleService rules;

    static long ms(String local) {
        return LocalDateTime.parse(local).atZone(ZONE).toInstant().toEpochMilli();
    }

    /** One child, saved on the phone at one time and received by HCM at another. */
    static void delivery(String worker, String project, String phone, String server) {
        String id = worker + phone + project;
        hcm.sql("INSERT INTO aa.project_task VALUES (?, 'aa', ?, 'ADMINISTRATION_SUCCESS', ?, ?, ?, ?, ?, '{}', false)")
                .params(id, project, worker, worker, id, ms(phone), ms(server)).update();
        hcm.sql("INSERT INTO aa.task_resource VALUES (?, 'aa', ?, 'pv1', 1, true, ?, false, ?)").params(id, id, ms(server), worker).update();
    }

    /** Packs given out in one record, also through the account of somebody else's phone. */
    static void gave(String worker, String account, int packs, String time) {
        String id = worker + account + time;
        hcm.sql("INSERT INTO aa.project_task VALUES (?, 'aa', 'v1', 'ADMINISTRATION_SUCCESS', ?, ?, ?, ?, ?, '{}', false)")
                .params(id, worker, account, id, ms(time), ms(time)).update();
        hcm.sql("INSERT INTO aa.task_resource VALUES (?, 'aa', ?, 'pv1', ?, true, ?, false, ?)").params(id, id, packs, ms(time), account).update();
    }

    /** The worker received this many packs before the day. */
    static void stock(String worker, long packs) {
        hcm.sql("INSERT INTO aa.stock VALUES (?, 'aa', 'pv1', ?, 'v1', 'PROJECT', 'DISPATCHED', 'WAREHOUSE', 'wh', 'STAFF', ?, "
                + "'{\"fields\": [{\"key\": \"status\", \"value\": \"ACCEPTED\"}]}', ?, false, ?)")
                .params("s" + worker, packs, worker, ms("2026-01-10T08:00"), ms("2026-01-10T08:00")).update();
    }

    ResultActions start(String user, String more) throws Exception {
        return DigitCalls.call(mvc, user, "aa", "/analysis/v1/_create", "'Analysis':{'tenantId':'aa','campaignNumber':'CMP-1'" + more + "}");
    }

    ResultActions search(String user, String more) throws Exception {
        return DigitCalls.call(mvc, user, "aa", "/analysis/v1/_search?limit=10&offset=0", "'Analysis':{'campaignNumber':'CMP-1'" + more + "}");
    }

    /** Presses the button and waits, as the dashboard does. */
    JsonNode analyse(String until, String more) throws Exception {
        long id = DigitCalls.body(start("cm", ",'dataUntil':" + ms(until) + more).andExpect(status().isAccepted())).at("/Analysis/id").asLong();
        Awaitility.await().atMost(Duration.ofSeconds(30)).pollInterval(Duration.ofMillis(50))
                .until(() -> !List.of("QUEUED", "RUNNING").contains(db.sql("SELECT status FROM analysis WHERE id = ?").param(id).query(String.class).single()));
        return DigitCalls.body(search("cm", ",'id':[" + id + "]")).at("/Analyses/0");
    }

    static void found(JsonNode analysis, long records, int workers, int raised, int updated) {
        assertThat(analysis.at("/found").toString())
                .isEqualTo("{\"newRecords\":%d,\"workers\":%d,\"flagsRaised\":%d,\"flagsUpdated\":%d}".formatted(records, workers, raised, updated));
    }

    static String rule(JsonNode analysis, String id) {
        return StreamSupport.stream(analysis.at("/byRule").spliterator(), false).filter(r -> r.at("/ruleId").asText().equals(id))
                .map(r -> r.at("/status").asText()).findFirst().orElse("missing");
    }

    int flags(String ruleId) {
        return db.sql("SELECT count(*) FROM flag WHERE rule_id = ?").param(ruleId).query(Integer.class).single();
    }

    @Test
    @Order(1)
    void nothingRunsUntilSomebodyAsks() throws Exception {
        Awaitility.await().atMost(Duration.ofSeconds(20)).until(runner::isReady);
        db.sql("UPDATE rule_version SET status = 'PAUSED' WHERE status = 'ACTIVE' AND rule_id NOT IN ('R-HOURS-01', 'R-LOAD-01')").update();
        db.sql("INSERT INTO assignment VALUES ('cm','d1/',3,'cm@example.org'), ('s1','d1/b1/',1,'s1@example.org')").update();
        for (String w : List.of("early", "quiet", "later", "slow")) stock(w, 100);
        delivery("early", "v1", "2026-01-15T08:30", "2026-01-15T09:00");
        delivery("early", "v1", "2026-01-15T10:00", "2026-01-15T10:01");
        delivery("quiet", "v2", "2026-01-15T08:50", "2026-01-15T09:00");
        delivery("stranger", "other", "2026-01-15T08:10", "2026-01-15T09:00");

        search("cm", "").andExpect(status().isOk()).andExpect(jsonPath("$.Current.mode").value("ON_DEMAND")).andExpect(jsonPath("$.Current.mayStart").value(true))
                .andExpect(jsonPath("$.Current.runningId").isEmpty()).andExpect(jsonPath("$.Current.analysedUntil").isEmpty())
                .andExpect(jsonPath("$.TotalCount").value(0)).andExpect(jsonPath("$.Analyses").isEmpty());
        search("s1", "").andExpect(jsonPath("$.Current.mayStart").value(false));
        DigitCalls.call(mvc, "s1", "aa", "/supervisor/v1/_search", "").andExpect(jsonPath("$.Supervisor.campaign.id").value("CMP-1"))
                .andExpect(jsonPath("$.Supervisor.campaign.name").value("Malaria round 1")).andExpect(jsonPath("$.Supervisor.campaign.day").value("2026-01-15"))
                .andExpect(jsonPath("$.Supervisor.campaign.tz").value("Asia/Kolkata"))
                .andExpect(jsonPath("$.Supervisor.campaign.startDate").value(ms("2026-01-14T00:00")))
                .andExpect(jsonPath("$.Supervisor.campaign.endDate").value(ms("2026-01-16T23:59:59")));
        assertThat(flags("R-HOURS-01")).isZero();
    }

    @ParameterizedTest
    @Order(2)
    @CsvSource(delimiter = '|', textBlock = """
            s1 | aa | CMP-1 |                               | 403 | NOT_AUTHORIZED
            cm | bb | CMP-1 |                               | 400 | TENANT_ID_INVALID
            cm | aa | CMP-2 |                               | 400 | NON_EXISTENT_ENTITY
            cm | aa | CMP-1 | ,'scope':'SOME'               | 400 | INVALID_ENTITY
            cm | aa | CMP-1 | ,'fromDay':'2026-01-16'       | 400 | INVALID_ENTITY
            cm | aa | CMP-1 | ,'fromDay':'2025-01-16'       | 400 | INVALID_ENTITY
            cm | aa | CMP-1 | ,'dataUntil':1600000000000    | 400 | INVALID_ENTITY
            cm | aa | CMP-1 | ,'dataUntil':1900000000000    | 400 | INVALID_ENTITY""")
    void aWrongRequestStartsNothing(String user, String tenant, String campaign, String more, int status, String code) throws Exception {
        DigitCalls.call(mvc, user, "aa", "/analysis/v1/_create", "'Analysis':{'tenantId':'" + tenant + "','campaignNumber':'" + campaign + "'"
                + (more == null ? "" : more) + "}").andExpect(status().is(status)).andExpect(jsonPath("$.Errors[0].code").value(code));
        assertThat(db.sql("SELECT count(*) FROM analysis").query(Integer.class).single()).isZero();
    }

    @Test
    @Order(3)
    void theFirstClickChecksWhoeverHasSynced() throws Exception {
        JsonNode first = analyse("2026-01-15T11:00", "");
        found(first, 3, 2, 2, 0);
        assertThat(first.at("/status").asText()).isEqualTo("COMPLETED");
        assertThat(rule(first, "R-HOURS-01")).isEqualTo("DONE");
        assertThat(rule(first, "R-LOAD-01")).isEqualTo("WAITS_FOR_DAY_END");
        assertThat(first.at("/progress").toString()).isEqualTo("{\"rulesDone\":2,\"rulesTotal\":2,\"daysDone\":1,\"daysTotal\":1}");
        assertThat(first.at("/dataFrom").asLong()).isEqualTo(ms("2026-01-15T00:00"));

        search("cm", "").andExpect(jsonPath("$.Current.analysedUntil").value(ms("2026-01-15T11:00"))).andExpect(jsonPath("$.Current.mayStart").value(true));
        // The counts are about the whole campaign, and this supervisor has one part of it.
        search("s1", "").andExpect(jsonPath("$.Analyses[0].status").value("COMPLETED")).andExpect(jsonPath("$.Analyses[0].found").isEmpty())
                .andExpect(jsonPath("$.Analyses[0].byRule").isEmpty());
    }

    @Test
    @Order(4)
    void theNextClickReadsOnlyWhatArrivedSince() throws Exception {
        // Proof that nobody without new records is read again: HCM does not even have them any more.
        hcm.sql("DELETE FROM aa.project_task WHERE clientcreatedby = 'quiet'").update();
        // Worked in the morning without a network, and synced at the delivery centre in the evening.
        for (int minute = 10; minute < 40; minute++) delivery("later", "v1", "2026-01-15T11:" + minute, "2026-01-15T17:30");
        delivery("early", "v1", "2026-01-15T08:40", "2026-01-15T17:20");
        // HCM stamped it before 11:00, but it was not in the database yet when the first analysis read.
        delivery("slow", "v2", "2026-01-15T08:15", "2026-01-15T10:55");

        JsonNode second = analyse("2026-01-15T18:00", "");
        found(second, 32, 2, 1, 1);
        assertThat(second.at("/dataFrom").asLong()).isEqualTo(ms("2026-01-15T11:00"));
        assertThat(day.arrivedBy(Instant.ofEpochMilli(ms("2026-01-15T18:00")))).as("of the four workers").hasSize(3 + 32);
        assertThat(flags("R-HOURS-01")).isEqualTo(3);
        assertThat(db.sql("SELECT measured FROM flag WHERE rule_id = 'R-HOURS-01' ORDER BY id").query(Integer.class).list()).containsExactly(2, 1, 1);

        long id = second.at("/id").asLong();
        DigitCalls.call(mvc, "s1", "aa", "/flag/v1/_search?limit=10&offset=0", "'Flag':{'analysisId':[" + id + "]}")
                .andExpect(jsonPath("$.TotalCount").value(1)).andExpect(jsonPath("$.Flags[*].analysisId").value(contains((int) id)));
        DigitCalls.call(mvc, "cm", "aa", "/flag/v1/_search?limit=10&offset=0", "'Flag':{'analysisId':[" + id + "]}")
                .andExpect(jsonPath("$.TotalCount").value(0)); // a manager sees a flag once it is reported
    }

    @Test
    @Order(5)
    void theNextMorningBringsTheLateRecordsAndTheRulesThatWaited() throws Exception {
        for (int minute = 10; minute < 40; minute++) delivery("nostock", "v1", "2026-01-15T12:" + minute, "2026-01-15T21:00");
        delivery("nostock", "v1", "2026-01-15T18:30", "2026-01-16T08:00");
        stock("shared", 100);
        gave("shared", "colleague", 60, "2026-01-12T12:00");
        gave("shared", "shared", 160, "2026-01-15T22:00");
        JsonNode third = analyse("2026-01-16T09:00", "");
        found(third, 32, 2, 4, 0); // one flag of each rule for both workers
        assertThat(rule(third, "R-LOAD-01")).isEqualTo("DONE");
        assertThat(flags("R-LOAD-01")).isEqualTo(2);
    }

    @Test
    @Order(6)
    void nothingNewChangesNothing() throws Exception {
        found(analyse("2026-01-16T09:00", ""), 0, 0, 0, 0);
        found(analyse("2026-01-16T09:20", ""), 0, 0, 0, 0);
    }

    /** What the worker gave out before through a colleague's phone still counts, so the flag about the stock keeps its number. */
    @Test
    @Order(7)
    void aNewRecordDoesNotHideOlderOnesOfAnotherAccount() throws Exception {
        delivery("shared", "v1", "2026-01-15T13:00", "2026-01-16T09:25");
        found(analyse("2026-01-16T09:30", ""), 1, 1, 0, 0);
    }

    @Test
    @Order(8)
    void aFailedReadIsReadAgainByTheNextOne() throws Exception {
        delivery("quiet", "v2", "2026-01-15T07:00", "2026-01-16T10:00");
        hcm.sql("ALTER TABLE aa.project_task RENAME TO away").update();
        JsonNode failed = analyse("2026-01-16T11:00", "");
        assertThat(failed.at("/status").asText()).isEqualTo("FAILED");
        assertThat(failed.at("/problem/code").asText()).isEqualTo("NOT_READY");
        assertThat(failed.at("/found").isNull()).isTrue();
        search("cm", "").andExpect(jsonPath("$.Current.analysedUntil").value(ms("2026-01-16T09:30")));

        hcm.sql("ALTER TABLE aa.away RENAME TO project_task").update();
        hcm.sql("ALTER TABLE aa.stock RENAME COLUMN transactiontype TO away").update(); // only the stock rule reads it
        JsonNode partial = analyse("2026-01-16T11:00", "");
        assertThat(partial.at("/status").asText()).isEqualTo("PARTIAL");
        assertThat(rule(partial, "R-LOAD-01")).isEqualTo("FAILED");
        assertThat(rule(partial, "R-HOURS-01")).isEqualTo("DONE");
        found(partial, 1, 1, 0, 0); // still one visit too early: the earlier one was deleted above
        search("cm", "").andExpect(jsonPath("$.Current.analysedUntil").value(ms("2026-01-16T09:30")));

        hcm.sql("ALTER TABLE aa.stock RENAME COLUMN away TO transactiontype").update();
        JsonNode whole = analyse("2026-01-16T12:00", "");
        assertThat(whole.at("/status").asText()).isEqualTo("COMPLETED");
        assertThat(whole.at("/dataFrom").asLong()).isEqualTo(ms("2026-01-16T09:30"));
        assertThat(whole.at("/found/newRecords").asLong()).isEqualTo(1);
    }

    @Test
    @Order(9)
    void onlyOneRunsAtATimeAndARestartEndsIt() throws Exception {
        long id = db.sql("INSERT INTO analysis (scope, status, from_day, data_from, data_until, created_by) VALUES ('NEW', 'RUNNING', '2026-01-15', now(), now(), 'cm') "
                + "RETURNING id").query(Long.class).single();
        start("cm", "").andExpect(status().isBadRequest()).andExpect(jsonPath("$.Errors[0].code").value("ANALYSIS_RUNNING"))
                .andExpect(jsonPath("$.Errors[0].params[0]").value(String.valueOf(id)));
        search("cm", "").andExpect(jsonPath("$.Current.runningId").value(id)).andExpect(jsonPath("$.Current.mayStart").value(false));

        AnalysisRunner afterRestart = app.createBean(AnalysisRunner.class);
        ReflectionTestUtils.invokeMethod(afterRestart, "look");
        Awaitility.await().atMost(Duration.ofSeconds(20)).until(afterRestart::isReady);
        assertThat(afterRestart.state()).isEqualTo("ready");
        app.destroyBean(afterRestart);
        search("cm", ",'id':[" + id + "]").andExpect(jsonPath("$.Analyses[0].status").value("FAILED"))
                .andExpect(jsonPath("$.Analyses[0].problem.code").value("INTERRUPTED"));
        assertThat(day.arrivedBy(Instant.ofEpochMilli(ms("2026-01-16T12:00")))).hasSize(2 + 1 + 30 + 1 + 1 + 31 + 2);
    }

    @Test
    @Order(10)
    void everythingAgainFindsWhatWasMissedAndRaisesNothingTwice() throws Exception {
        int before = flags("R-HOURS-01") + flags("R-LOAD-01");
        delivery("later", "v1", "2026-01-15T07:00", "2026-01-15T12:00"); // written to HCM's table hours after its stamp
        JsonNode all = analyse("2026-01-16T12:00", ",'scope':'ALL','fromDay':'2026-01-14'");
        assertThat(all.at("/status").asText()).isEqualTo("COMPLETED");
        assertThat(all.at("/progress/daysTotal").asInt()).isEqualTo(2);
        found(all, 69, 6, 1, 0);
        assertThat(flags("R-HOURS-01") + flags("R-LOAD-01")).isEqualTo(before + 1);
    }

    /** The campaign ends on 16 January at midnight. */
    @Test
    @Order(11)
    void theRulesStayTheSameUntilTheCampaignEnds() throws Exception {
        int version = TestRules.real("R-RATE-01").version();
        String change = RuleApiTest.rate(35, 10, ",'reason':'Too many false alarms','basedOnVersion':" + version);
        RuleApiTest.fails(DigitCalls.call(mvc, "cm", "aa", "/rule/v1/_create", change), 400, "CAMPAIGN_RUNNING");
        for (String action : List.of("ACTIVATE", "PAUSE", "REJECT")) RuleApiTest.fails(decide(version, action), 400, "CAMPAIGN_RUNNING");
        DigitCalls.call(mvc, "cm", "aa", "/rule/v1/_preview", change).andExpect(status().isOk());
        // What the AI layer suggests waits as a draft.
        int draft = rules.draft(TestRules.real("R-RATE-01"), version, "Learned", "cm", ProposedBy.AI).rule().version();
        RuleApiTest.fails(decide(draft, "ACTIVATE"), 400, "CAMPAIGN_RUNNING");

        analyse("2026-01-17T00:00", "");
        DigitCalls.call(mvc, "cm", "aa", "/rule/v1/_create", change).andExpect(status().isAccepted());
        decide(draft, "ACTIVATE").andExpect(status().isAccepted()).andExpect(jsonPath("$.Rule.status").value("ACTIVE"));
    }

    private ResultActions decide(int version, String action) throws Exception {
        return DigitCalls.call(mvc, "cm", "aa", "/rule/v1/_update",
                "'Rule':{'id':'R-RATE-01','version':" + version + "},'workflow':{'action':'" + action + "','comments':'Agreed'}");
    }
}
