package org.egov.fieldwatch.campaigns;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.everyItem;
import static org.hamcrest.Matchers.is;
import static org.hamcrest.Matchers.lessThanOrEqualTo;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.util.List;
import org.egov.fieldwatch.TestUsers;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.ResultActions;

/** One service with three campaigns: CMP-1 of the state aa as always, CMP-2 of the state bb, and CMP-3, a second one of aa. */
@SpringBootTest
@AutoConfigureMockMvc
class MoreCampaignsTest {
    private static final String BB = "fieldwatch_bb_cmp_2", AA_TOO = "fieldwatch_aa_cmp_3";

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) throws IOException {
        EmbeddedPostgres postgres = EmbeddedPostgres.start();
        registry.add("spring.datasource.url", () -> postgres.getJdbcUrl("postgres", "postgres"));
        registry.add("fieldwatch.auth.users", () -> TestUsers.all() + ",cm:" + TestUsers.hash() + ",s2:" + TestUsers.hash());
        registry.add("fieldwatch.tenant", () -> "aa");
        registry.add("fieldwatch.campaign", () -> "CMP-1");
        registry.add("fieldwatch.campaigns.more", () -> "bb:CMP-2:2026-01-15:Africa/Lagos,aa:CMP-3:2026-01-16");
    }

    @Autowired MockMvc mvc;

    /** s1 works in all three campaigns, s10 only in bb, d only in the second campaign of aa. */
    @BeforeAll
    static void people(@Autowired JdbcClient db) {
        for (String row : List.of("public:s1", BB + ":s1", BB + ":s10", AA_TOO + ":s1", AA_TOO + ":d")) {
            String[] at = row.split(":");
            db.sql("INSERT INTO " + at[0] + ".assignment (user_id, area_path, level, email) VALUES (?, 'd1/', 2, 'x@example.invalid')").param(at[1]).update();
        }
        for (String schema : List.of("public", BB, AA_TOO)) manages(db, schema, "cm");
        manages(db, "public", "s2");
        flag(db, "public", "aa", "CMP-1", "W-ONE");
        flag(db, BB, "bb", "CMP-2", "W-TWO");
        flag(db, AA_TOO, "aa", "CMP-3", "W-THREE");
    }

    private static void manages(JdbcClient db, String schema, String user) {
        db.sql("INSERT INTO " + schema + ".assignment (user_id, area_path, level, email) VALUES (?, 'd1/', 3, 'x@example.invalid')").param(user).update();
    }

    private static void flag(JdbcClient db, String schema, String tenant, String campaign, String worker) {
        db.sql("INSERT INTO " + schema + """
                .flag (fingerprint, rule_id, rule_version, severity, tenant, campaign, worker_ref, area_path, day, measured, threshold, evidence,
                    level, event_at, detected_at)
                SELECT 'made-up', rule_id, version, 'medium', ?, ?, ?, 'd1/b1/a1/', DATE '2026-01-15', 30, 20, '{}', 2, now(), now()
                FROM\s""" + schema + ".rule_version WHERE rule_id = 'R-RATE-01'").params(tenant, campaign, worker).update();
    }

    private ResultActions signIn(String user) throws Exception {
        return mvc.perform(post("/user/oauth/token").contentType(MediaType.APPLICATION_FORM_URLENCODED)
                .param("username", user).param("password", "test-password"));
    }

    private String token(String user) throws Exception {
        return JsonPath.read(signIn(user).andExpect(status().isOk()).andReturn().getResponse().getContentAsString(), "$.access_token");
    }

    private ResultActions call(String token, String tenant, String path) throws Exception {
        String rest = path.equals("/flag/v1/_search") ? ",\"Flag\":{}}" : "}";
        return mvc.perform(post(path).queryParam("tenantId", tenant).queryParam("limit", "50").queryParam("offset", "0").contentType("application/json")
                .content("{\"RequestInfo\":{\"apiId\":\"fieldwatch\",\"authToken\":\"" + token + "\"}" + rest));
    }

    @ParameterizedTest
    @CsvSource({
        "s1, s1, aa, W-ONE", "s1@aa, s1, aa, W-ONE", "s1@CMP-1, s1, aa, W-ONE", // the service's own campaign first
        "s10, s10, bb, W-TWO", "s1@bb, s1, bb, W-TWO", "s1@cmp-2, s1, bb, W-TWO",
        "d, d, aa, W-THREE", "d@aa, d, aa, W-THREE", "s1@CMP-3, s1, aa, W-THREE"})
    void everybodySeesOnlyTheCampaignTheySignedInTo(String typed, String user, String tenant, String worker) throws Exception {
        String answer = signIn(typed).andExpect(status().isOk()).andExpect(jsonPath("$.UserRequest.userName").value(user))
                .andExpect(jsonPath("$.UserRequest.tenantId").value(tenant)).andReturn().getResponse().getContentAsString();
        call(JsonPath.read(answer, "$.access_token"), tenant, "/flag/v1/_search").andExpect(status().isOk())
                .andExpect(jsonPath("$.Flags.length()").value(1)).andExpect(jsonPath("$.Flags[0].tenantId").value(tenant))
                .andExpect(jsonPath("$.Flags[0].workerRef").value(worker));
    }

    /** The shared log filter leaves some addresses out, and a browser may add the character set. */
    @ParameterizedTest
    @CsvSource({"/metrics/v1/_search, application/json", "/supervisor/v1/_search, application/json;charset=UTF-8", "/rule/v1/_search, application/json"})
    void everyCallFindsItsCampaign(String path, String type) throws Exception {
        mvc.perform(post(path).queryParam("tenantId", "bb").contentType(type).content("{\"RequestInfo\":{\"authToken\":\"" + token("s1@bb") + "\"}}"))
                .andExpect(status().isOk());
    }

    @Test
    void aBodyThatIsNotJsonIsAnsweredAsAlways() throws Exception {
        mvc.perform(post("/flag/v1/_search").queryParam("tenantId", "bb").contentType("application/json").content("{\"RequestInfo\":")).andExpect(status().isBadRequest());
    }

    @Test
    void theFieldTenantIdOfHcmNamesTheStateToo() throws Exception {
        mvc.perform(post("/user/oauth/token").contentType(MediaType.APPLICATION_FORM_URLENCODED).param("username", "s1")
                .param("password", "test-password").param("tenantId", "bb")).andExpect(jsonPath("$.UserRequest.tenantId").value("bb"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"s1@cc", "nobody@", "@bb", "made-up@bb"})
    void anUnknownStateOrUserIsRefusedAsAlways(String typed) throws Exception {
        signIn(typed).andExpect(status().isBadRequest()).andExpect(jsonPath("$.error_description").value("Invalid login credentials"));
    }

    @Test
    void aSignInOfOneStateIsNoneInAnother() throws Exception {
        call(token("s10"), "aa", "/flag/v1/_search").andExpect(status().isBadRequest()).andExpect(jsonPath("$.Errors[0].code").value("TENANT_ID_INVALID"));
        call(token("s1"), "bb", "/flag/v1/_search").andExpect(status().isBadRequest());
        call("made-up", "bb", "/flag/v1/_search").andExpect(status().isUnauthorized());
    }

    @Test
    void theOldCallsAndSigningOutFollowTheTokenToo() throws Exception {
        String token = token("s1@bb");
        mvc.perform(get("/api/flags").header("Authorization", "Bearer " + token)).andExpect(status().isOk()).andExpect(jsonPath("$.items[0].worker_ref").value("W-TWO"));
        call(token, "bb", "/user/_logout").andExpect(status().isOk());
        call(token, "bb", "/supervisor/v1/_search").andExpect(status().isUnauthorized());
    }

    /** cm manages all three campaigns, s2 only the first one. The list never shows another state, and not what a manager does not look after. */
    @ParameterizedTest
    @CsvSource({"cm, aa, CMP-1 CMP-3", "cm@CMP-3, aa, CMP-1 CMP-3", "cm@bb, bb, CMP-2", "s2, aa, CMP-1"})
    void aManagerSeesTheirCampaignsOfTheState(String typed, String tenant, String numbers) throws Exception {
        call(token(typed), tenant, "/campaign/v1/_search").andExpect(status().isOk())
                .andExpect(jsonPath("$.TotalCount").value(numbers.split(" ").length))
                .andExpect(jsonPath("$.Campaigns[*].campaignNumber", contains(numbers.split(" "))))
                .andExpect(jsonPath("$.Campaigns[*].tenantId", everyItem(is(tenant)))).andExpect(jsonPath("$.Campaigns[*].running", everyItem(is(true))));
    }

    private ResultActions open(String token, String tenant, String campaign) throws Exception {
        return mvc.perform(post("/campaign/v1/_open").queryParam("tenantId", tenant).contentType("application/json")
                .content("{\"RequestInfo\":{\"authToken\":\"" + token + "\"},\"Campaign\":{\"campaignNumber\":\"" + campaign + "\"}}"));
    }

    @Test
    void aManagerGoesToAnotherCampaignAndBackWithoutThePassword() throws Exception {
        String token = token("cm");
        for (String at : List.of("CMP-3 W-THREE", "CMP-1 W-ONE")) {
            String[] to = at.split(" ");
            token = JsonPath.read(open(token, "aa", to[0]).andExpect(status().isOk()).andExpect(jsonPath("$.UserRequest.userName").value("cm"))
                    .andExpect(jsonPath("$.UserRequest.tenantId").value("aa")).andExpect(jsonPath("$.expires_in", lessThanOrEqualTo(43200)))
                    .andReturn().getResponse().getContentAsString(), "$.access_token");
            call(token, "aa", "/flag/v1/_search").andExpect(status().isOk()).andExpect(jsonPath("$.Flags[0].workerRef").value(to[1]));
        }
    }

    @ParameterizedTest
    @CsvSource({"s2, CMP-3", "cm, CMP-2", "cm, CMP-9"}) // not their campaign, another state, not there at all
    void aCampaignThatIsNotTheirsDoesNotOpen(String user, String campaign) throws Exception {
        open(token(user), "aa", campaign).andExpect(status().isBadRequest()).andExpect(jsonPath("$.Errors[0].code").value("NON_EXISTENT_ENTITY"));
    }

    @Test
    void onlyACampaignManagerChoosesACampaign() throws Exception {
        call(token("s1"), "aa", "/campaign/v1/_search").andExpect(status().isForbidden());
        open(token("s1"), "aa", "CMP-3").andExpect(status().isForbidden());
        open(token("cm"), "aa", " ").andExpect(status().isBadRequest()).andExpect(jsonPath("$.Errors[0].params[0]").value("Campaign.campaignNumber"));
        open("made-up", "aa", "CMP-3").andExpect(status().isUnauthorized());
    }

    @Test
    void aLiveStreamStaysWithItsCampaign() throws Exception {
        MvcResult open = call(token("s10"), "bb", "/flag/v1/_stream").andExpect(status().isOk()).andExpect(request().asyncStarted()).andReturn();
        assertThat(open.getRequest().getAttribute(CampaignRouter.class.getName())).isInstanceOf(CampaignEngine.class);
        open.getRequest().getAsyncContext().complete();
    }

    @Test
    void eachCampaignHasItsOwnRules(@Autowired JdbcClient db) {
        db.sql("UPDATE " + BB + ".rule_version SET status = 'PAUSED' WHERE rule_id = 'R-SPOT-01'").update();
        for (String schema : List.of("public", AA_TOO)) {
            assertThat(db.sql("SELECT status FROM " + schema + ".rule_version WHERE rule_id = 'R-SPOT-01'").query(String.class).list()).containsExactly("ACTIVE");
        }
    }
}
