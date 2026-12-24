package org.egov.fieldwatch;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.containsInAnyOrder;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.Map;
import org.egov.fieldwatch.checks.Finding;
import org.egov.fieldwatch.checks.Rule;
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

/** The calls in the style of the HCM services, under /fieldwatch. */
@SpringBootTest
@AutoConfigureMockMvc
class DigitApiTest {
    private static final Instant NOW = Instant.parse("2026-01-15T06:00:00Z");
    private static final String PAGE = "&limit=50&offset=0";

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) throws IOException {
        EmbeddedPostgres postgres = EmbeddedPostgres.start();
        registry.add("spring.datasource.url", () -> postgres.getJdbcUrl("postgres", "postgres"));
        registry.add("fieldwatch.auth.users", TestUsers::all);
        registry.add("fieldwatch.tenant", () -> "aa");
    }

    @Autowired MockMvc mvc;
    @Autowired FindingStore findings;
    @Autowired RuleBook rules;
    @Autowired JdbcClient db;
    String token;
    long id;

    @BeforeEach
    void oneFlag() throws Exception {
        db.sql("TRUNCATE outbox, flag_event, flag, assignment").update();
        db.sql("INSERT INTO assignment VALUES ('s1','d1/b1/a1/',1,'s1@example.org'), ('s10','d1/b1/a10/',1,'s10@example.org'), ('d','d1/',2,'d@example.org')").update();
        id = raise("R-RATE-01", "W-1", "d1/b1/a1/");
        token = signIn("s1");
    }

    long raise(String ruleId, String worker, String area) {
        Rule rule = rules.rules().stream().filter(r -> r.id().equals(ruleId)).findFirst().orElseThrow();
        assertThat(findings.save(new Finding(rule, "c1", worker, area, LocalDate.parse("2026-01-15"), BigDecimal.valueOf(35), BigDecimal.valueOf(20),
                NOW, Map.of("window_start", "x")), NOW)).isTrue();
        return db.sql("SELECT max(id) FROM flag").query(Long.class).single();
    }

    ResultActions form(String user, String password) throws Exception {
        return mvc.perform(post("/user/oauth/token").param("username", user).param("password", password).param("grant_type", "password")
                .param("scope", "read").param("userType", "EMPLOYEE").contentType("application/x-www-form-urlencoded"));
    }

    String signIn(String user) throws Exception {
        return JsonPath.read(form(user, TestUsers.PASSWORD).andExpect(status().isOk()).andReturn().getResponse().getContentAsString(), "$.access_token");
    }

    /** rest: the part after RequestInfo, with single quotes. */
    ResultActions call(String path, String rest) throws Exception {
        String info = "{'RequestInfo':{'apiId':'fieldwatch','ver':'1.0','ts':1,'msgId':'7|en_IN','authToken':'" + token + "','plainAccessRequest':{},"
                + "'userInfo':{'userName':'d','roles':[{'code':'CAMPAIGN_MANAGER'}]}}" + (rest.isEmpty() ? "" : "," + rest) + "}";
        return mvc.perform(post(path).contentType("application/json").content(info.replace('\'', '"')));
    }

    ResultActions update(int version, String rest) throws Exception {
        return call("/flag/v1/_update?tenantId=aa", "'Flag':{'id':" + id + ",'tenantId':'aa','rowVersion':" + version + rest);
    }

    ResultActions fails(ResultActions answer, int status, String code) throws Exception {
        return answer.andExpect(status().is(status)).andExpect(jsonPath("$.Errors[0].code").value(code)).andExpect(jsonPath("$.ResponseInfo").isEmpty());
    }

    @Test
    void signInAnswersLikeTheHcmUserService() throws Exception {
        form("d", TestUsers.PASSWORD).andExpect(status().isOk()).andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.token_type").value("bearer")).andExpect(jsonPath("$.expires_in").value(43200))
                .andExpect(jsonPath("$.UserRequest.userName").value("d")).andExpect(jsonPath("$.UserRequest.tenantId").value("aa"))
                .andExpect(jsonPath("$.UserRequest.roles[0].code").value("DISTRICT_SUPERVISOR"));
        for (String user : new String[] {"d", "ghost"}) {
            form(user, "wrong").andExpect(status().isBadRequest()).andExpect(jsonPath("$.error_description").value("Invalid login credentials"));
        }
    }

    @Test
    void supervisorSearchTellsTheUsersAreas() throws Exception {
        call("/supervisor/v1/_search?tenantId=aa", "").andExpect(status().isOk()).andExpect(jsonPath("$.ResponseInfo.msgId").value("7|en_IN"))
                .andExpect(jsonPath("$.ResponseInfo.status").value("successful")).andExpect(jsonPath("$.Supervisor.userName").value("s1"))
                .andExpect(jsonPath("$.Supervisor.roles").value(contains("FIELD_SUPERVISOR")))
                .andExpect(jsonPath("$.Supervisor.assignments[0].areaPath").value("d1/b1/a1/"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"/flag/v1/_search", "/flag/v1/_update", "/flag/v1/_stream", "/flag/summary/v1/_search", "/flag/activity/v1/_search",
            "/supervisor/v1/_search", "/user/_logout", "/metrics/v1/_search", "/insight/v1/_search", "/insight/v1/_create", "/insight/v1/_update", "/rule/v1/_search",
            "/rule/v1/_create", "/rule/v1/_preview", "/rule/v1/_update", "/signal/v1/_search", "/advice/v1/_search", "/suggestion/v1/_search",
            "/suggestion/v1/_create", "/suggestion/v1/_update", "/question/v1/_search", "/question/v1/_answer",
            "/case/v1/_search", "/case/v1/_update", "/penalty/v1/_create", "/analysis/v1/_search", "/analysis/v1/_create"})
    void everyCallChecksTokenStateAndRoleBeforeItsFields(String path) throws Exception {
        String good = token;
        token = "made-up";
        fails(call(path + "?tenantId=aa", ""), 401, "InvalidAccessTokenException");
        mvc.perform(post(path + "?tenantId=aa").contentType("application/json").content("{}")).andExpect(status().isUnauthorized());
        token = good;
        fails(call(path + "?tenantId=bb", ""), 400, "TENANT_ID_INVALID");
        fails(call(path, ""), 400, "TENANT_ID_INVALID");
        token = signIn("nobody"); // no area, so no role
        fails(call(path + "?tenantId=aa", ""), 403, "NOT_AUTHORIZED");
    }

    @Test
    void signingOutStopsTheToken() throws Exception {
        call("/user/_logout?tenantId=aa", "'access_token':'" + token + "'").andExpect(status().isOk()).andExpect(jsonPath("$.ResponseInfo").exists());
        fails(call("/supervisor/v1/_search?tenantId=aa", ""), 401, "InvalidAccessTokenException");
    }

    @Test
    void aListHasShortRowsAndAnIdBringsEverything() throws Exception {
        call("/flag/v1/_search?tenantId=aa" + PAGE, "'Flag':{'status':['NEW','IN_REVIEW'],'severity':['high'],'areaPath':'d1/b1/','fromDay':'2026-01-15'}")
                .andExpect(status().isOk()).andExpect(jsonPath("$.TotalCount").value(1)).andExpect(jsonPath("$.Flags[0].id").value(id))
                .andExpect(jsonPath("$.Flags[0].tenantId").value("aa")).andExpect(jsonPath("$.Flags[0].campaignNumber").value("c1"))
                .andExpect(jsonPath("$.Flags[0].ruleId").value("R-RATE-01")).andExpect(jsonPath("$.Flags[0].eventAt").value(NOW.toEpochMilli()))
                .andExpect(jsonPath("$.Flags[0].rowVersion").value(1)).andExpect(jsonPath("$.Flags[0].trail").doesNotExist());
        call("/flag/v1/_search?tenantId=aa" + PAGE, "'Flag':{'id':[" + id + "]}").andExpect(jsonPath("$.Flags[0].trail[0].actor").value("engine"))
                .andExpect(jsonPath("$.Flags[0].evidence.window_start").value("x")).andExpect(jsonPath("$.Flags[0].day").value("2026-01-15"))
                .andExpect(jsonPath("$.Flags[0].allowedActions").value(containsInAnyOrder("START_REVIEW", "DISMISS")))
                .andExpect(jsonPath("$.Flags[0].auditDetails.lastModifiedBy").value("engine"));
        call("/flag/v1/_search?tenantId=aa" + PAGE, "'Flag':{'id':[999999]}").andExpect(status().isOk()).andExpect(jsonPath("$.Flags").isEmpty());
    }

    @Test
    void pagesAndChangesSinceALook() throws Exception {
        raise("R-HOURS-01", "W-2", "d1/b1/a1/");
        call("/flag/v1/_search?tenantId=aa&limit=1&offset=1", "'Flag':{}").andExpect(jsonPath("$.TotalCount").value(2))
                .andExpect(jsonPath("$.Flags.length()").value(1)).andExpect(jsonPath("$.Flags[0].workerRef").value("W-2"));
        long looked = db.sql("SELECT ceil(extract(epoch FROM max(changed_at)) * 1000) FROM flag").query(Long.class).single();
        String since = "/flag/v1/_search?tenantId=aa" + PAGE + "&lastChangedSince=" + looked;
        db.sql("UPDATE flag SET measured = measured").update(); // a run that finds the same
        call(since, "'Flag':{}").andExpect(jsonPath("$.TotalCount").value(0));
        Thread.sleep(2);
        update(1, "},'workflow':{'action':'START_REVIEW'}").andExpect(status().isAccepted());
        call(since, "'Flag':{}").andExpect(jsonPath("$.Flags[*].id").value(contains((int) id)));
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {"&limit=201&offset=0 | 'Flag':{} | limit", "&offset=0 | 'Flag':{} | limit", "&limit=5&offset=0 | 'x':1 | x",
            "&limit=5&offset=0 | 'Flag':{'status':['OPEN']} | status", "&limit=5&offset=0 | 'Flag':{'areaPath':'d1'} | areaPath",
            "&limit=5&offset=0 | 'Flag':{'fromDay':'soon'} | Flag.fromDay", "&limit=5&offset=0 | 'flag_id':3 | flag_id"})
    void aWrongRequestNamesTheField(String page, String body, String field) throws Exception {
        fails(call("/flag/v1/_search?tenantId=aa" + page, body), 400, "INVALID_ENTITY").andExpect(jsonPath("$.Errors[0].params[0]").value(field));
    }

    @Test
    void aFlagGoesThroughTheWholeCycle() throws Exception {
        update(1, "},'workflow':{'action':'START_REVIEW'}").andExpect(status().isAccepted()).andExpect(jsonPath("$.Flag.status").value("IN_REVIEW"));
        update(2, ",'context':{'contact_made':'CALL'}}").andExpect(jsonPath("$.Flag.context.contact_made").value("CALL"))
                .andExpect(jsonPath("$.Flag.status").value("IN_REVIEW"));
        fails(update(3, "},'workflow':{'action':'CONFIRM'}"), 400, "MISSING_FIELD").andExpect(jsonPath("$.Errors[0].params").value(contains("context.finding")));
        update(3, ",'context':{'finding':'Entered together'}},'workflow':{'action':'CONFIRM','comments':'ok'}").andExpect(status().isAccepted());
        update(4, ",'context':{'action_type':'RETRAIN'}},'workflow':{'action':'RECORD_ACTION'}").andExpect(status().isAccepted());
        update(5, ",'context':{'outcome':'Done'}},'workflow':{'action':'CLOSE'}").andExpect(jsonPath("$.Flag.trail.length()").value(6))
                .andExpect(jsonPath("$.Flag.trail[3].comments").value("ok")).andExpect(jsonPath("$.Flag.trail[3].actor").value("s1"));
        fails(update(6, ",'context':{'finding':'x'}}"), 400, "FINAL");
        // The old call shows the same flag, so both can be used side by side.
        mvc.perform(get("/api/flags/" + id).header("Authorization", "Bearer " + token)).andExpect(jsonPath("$.status").value("CLOSED"))
                .andExpect(jsonPath("$.row_version").value(6)).andExpect(jsonPath("$.changed_at").doesNotExist());
    }

    @Test
    void refusedChangesUseTheHcmCodes() throws Exception {
        fails(update(1, "},'workflow':{'action':'DISMISS'}"), 400, "MISSING_FIELD")
                .andExpect(jsonPath("$.Errors[0].params").value(contains("workflow.reasonCode")));
        fails(update(1, "},'workflow':{'action':'CLOSE'}"), 400, "MOVE_NOT_ALLOWED");
        fails(update(9, "},'workflow':{'action':'START_REVIEW'}"), 400, "MISMATCHED_ROW_VERSION");
        fails(update(1, "}"), 400, "MISSING_FIELD");
        fails(update(1, "},'workflow':{'action':'NOPE'}"), 400, "INVALID_ENTITY").andExpect(jsonPath("$.Errors[0].params[0]").value("workflow.action"));
        fails(call("/flag/v1/_update?tenantId=aa", "'Flag':{'id':" + id + ",'tenantId':'bb','rowVersion':1,'context':{}}"), 400, "TENANT_ID_INVALID");
        fails(call("/flag/v1/_update?tenantId=aa", "'Flag':{'id':" + id + ",'tenantId':'aa','context':{}}"), 400, "INVALID_ENTITY")
                .andExpect(jsonPath("$.Errors[0].params[0]").value("Flag.rowVersion"));
    }

    @Test
    void theBrowserCannotGiveItselfMoreRights() throws Exception {
        // Every request here claims to come from the campaign manager d. See call().
        long other = raise("R-RATE-01", "W-8", "d1/b1/a10/");
        call("/flag/v1/_search?tenantId=aa" + PAGE, "'Flag':{'id':[" + other + "]}").andExpect(jsonPath("$.TotalCount").value(0));
        fails(call("/flag/activity/v1/_search?tenantId=aa", "'Activity':{'flagId':" + other + "}"), 400, "NON_EXISTENT_ENTITY");
        update(1, "},'workflow':{'action':'START_REVIEW'}").andExpect(jsonPath("$.Flag.trail[1].actor").value("s1"));
        token = signIn("d");
        fails(update(2, ",'context':{'finding':'x'}}"), 400, "NON_EXISTENT_ENTITY");
        db.sql("UPDATE flag SET level = 2").update();
        fails(update(2, ",'context':{'finding':'x'}}"), 403, "NOT_ESCALATED");
    }

    @Test
    void aFlagOfAnotherStateIsNeverShown() throws Exception {
        db.sql("UPDATE flag SET tenant = 'bb'").update();
        call("/flag/v1/_search?tenantId=aa" + PAGE, "'Flag':{}").andExpect(jsonPath("$.TotalCount").value(0));
        call("/flag/summary/v1/_search?tenantId=aa", "").andExpect(jsonPath("$.Summary.open").value(0));
        fails(update(1, "},'workflow':{'action':'START_REVIEW'}"), 400, "NON_EXISTENT_ENTITY");
    }

    @Test
    void summaryAndActivity() throws Exception {
        call("/flag/summary/v1/_search?tenantId=aa", "").andExpect(jsonPath("$.Summary.open").value(1))
                .andExpect(jsonPath("$.Summary.areas[0].areaPath").value("d1/b1/a1/"));
        long second = raise("R-HOURS-01", "W-1", "d1/b1/a1/");
        call("/flag/activity/v1/_search?tenantId=aa", "'Activity':{'flagId':" + id + "}").andExpect(jsonPath("$.Activity.workerRef").value("W-1"))
                .andExpect(jsonPath("$.Activity.day").value("2026-01-15")).andExpect(jsonPath("$.Activity.otherFlagIds").value(contains((int) second)));
    }

    @Test
    void aReasonIsEnoughToDismissAndTheWorkersOtherFlagsShowIt() throws Exception {
        update(1, "},'workflow':{'action':'DISMISS','reasonCode':'BULK_ENTRY'}").andExpect(status().isAccepted())
                .andExpect(jsonPath("$.Flag.status").value("DISMISSED"));
        long second = raise("R-HOURS-01", "W-1", "d1/b1/a1/");
        raise("R-SYNC-01", "W-1", "d1/b1/a10/"); // outside this supervisor's area, so it stays hidden
        call("/flag/activity/v1/_search?tenantId=aa", "'Activity':{'flagId':" + second + "}")
                .andExpect(jsonPath("$.Activity.otherFlags[*].id").value(contains((int) id)))
                .andExpect(jsonPath("$.Activity.otherFlags[0].status").value("DISMISSED"))
                .andExpect(jsonPath("$.Activity.otherFlags[0].reasonCode").value("BULK_ENTRY"))
                .andExpect(jsonPath("$.Activity.otherFlags[0].title").isNotEmpty())
                .andExpect(jsonPath("$.Activity.otherFlags[0].eventAt").value(NOW.toEpochMilli()));
    }

    @Test
    void theDashboardMayCallFromItsOwnAddress() throws Exception {
        mvc.perform(options("/flag/v1/_search").header("Origin", "http://localhost:3000").header("Access-Control-Request-Method", "POST")
                .header("Access-Control-Request-Headers", "content-type")).andExpect(status().isOk());
        mvc.perform(get("/health")).andExpect(status().isOk()).andExpect(jsonPath("$.status").value("UP"));
    }
}
