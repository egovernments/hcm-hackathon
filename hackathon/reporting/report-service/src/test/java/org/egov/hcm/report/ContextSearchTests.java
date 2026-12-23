package org.egov.hcm.report;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

@SpringBootTest
@AutoConfigureMockMvc
@ContextConfiguration(initializers = AnalyticsTestStore.class)
@Import(TestContainersConfig.class)
class ContextSearchTests {

    static final String SEARCH = "/report-service/v1/meta/context/_search";
    static final String NATIONAL = user(1);
    static final String DISTRICT_A1 = user(2);
    static final String DISTRICT_A2 = user(3);
    static final String NO_ASSIGNMENT = user(4);

    @Autowired
    MockMvc mvc;

    @Autowired
    JsonMapper json;

    static String user(int n) {
        return "00000000-0000-4000-8000-%012d".formatted(n);
    }

    static Map<String, Object> request(String user, String role, String tenantId, String contextId) {
        Map<String, Object> requestInfo = new LinkedHashMap<>(Map.of("apiId", "test-ui", "ver", "1.0", "msgId", "msg-test-01"));
        if (user != null) {
            requestInfo.put("userInfo", Map.of("uuid", user, "tenantId", "tenant.a",
                    "roles", List.of(Map.of("code", role, "tenantId", "tenant.a"))));
        }
        Map<String, Object> criteria = new HashMap<>(Map.of("tenantId", tenantId));
        if (contextId != null) {
            criteria.put("contextId", contextId);
        }
        return new LinkedHashMap<>(Map.of("RequestInfo", requestInfo, "criteria", criteria));
    }

    ResultActions search(Map<String, Object> body) throws Exception {
        return mvc.perform(post(SEARCH).contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body)));
    }

    static void assertForbidden(ResultActions result, String code) throws Exception {
        result.andExpect(status().isForbidden())
                .andExpect(jsonPath("$.ResponseInfo.status").value("failed"))
                .andExpect(jsonPath("$.ResponseInfo.correlationId").isNotEmpty())
                .andExpect(jsonPath("$.Errors[0].code").value(code));
    }

    @Test
    void nationalUserGetsEveryAssignedCampaign() throws Exception {
        search(request(NATIONAL, "NATIONAL_SUPERVISOR", "tenant.a", null))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ResponseInfo.status").value("successful"))
                .andExpect(jsonPath("$.ResponseInfo.msgId").value("msg-test-01"))
                .andExpect(jsonPath("$.totalCount").value(2))
                .andExpect(jsonPath("$.contexts[*].contextId", contains("CTX-A", "CTX-B")))
                .andExpect(jsonPath("$.contexts[0].tenantId").value("tenant.a"))
                .andExpect(jsonPath("$.contexts[0].campaignType").value("SMC"))
                .andExpect(jsonPath("$.contexts[0].campaignStartDate").value("2026-11-01"))
                .andExpect(jsonPath("$.contexts[0].campaignEndDate").value("2027-01-31"))
                .andExpect(jsonPath("$.contexts[0].scopeKey").value("tenant.a|CTX-A|NATIONAL_SUPERVISOR|BND_COUNTRY_A"))
                .andExpect(jsonPath("$.contexts[0].role.code").value("NATIONAL_SUPERVISOR"))
                .andExpect(jsonPath("$.contexts[0].role.scopeLevel").value("COUNTRY"))
                .andExpect(jsonPath("$.contexts[0].role.personalData").value(false))
                .andExpect(jsonPath("$.contexts[0].role.historyVisibility").value("SCOPE"))
                .andExpect(jsonPath("$.contexts[0].boundaryRoots[0].code").value("BND_COUNTRY_A"))
                .andExpect(jsonPath("$.contexts[0].boundaryRoots[0].type").value("COUNTRY"))
                .andExpect(jsonPath("$.contexts[0].features", contains("SCHEDULE", "SHARE", "CHAT", "AUDIT", "ALERT")))
                .andExpect(jsonPath("$.contexts[0].formats", contains("XLSX", "CSV", "PDF")))
                .andExpect(jsonPath("$.contexts[0].limits.warnRows").value(200000))
                .andExpect(jsonPath("$.contexts[0].limits.previewSampleRows").value(5))
                .andExpect(jsonPath("$.contexts[0].limits.notificationPollSeconds").value(60))
                .andExpect(jsonPath("$.contexts[0].limits.rowLimits[*].format", contains("PDF", "XLSX", "CSV")));
    }

    @Test
    void eachDistrictUserGetsOnlyTheirDistrict() throws Exception {
        search(request(DISTRICT_A1, "DISTRICT_SUPERVISOR", "tenant.a", "CTX-A"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalCount").value(1))
                .andExpect(jsonPath("$.contexts[0].scopeKey").value("tenant.a|CTX-A|DISTRICT_SUPERVISOR|BND_DISTRICT_A1"))
                .andExpect(jsonPath("$.contexts[0].boundaryRoots[*].code", contains("BND_DISTRICT_A1")))
                .andExpect(jsonPath("$.contexts[0].boundaryRoots[0].type").value("DISTRICT"))
                .andExpect(jsonPath("$.contexts[0].role.personalData").value(true));
        search(request(DISTRICT_A2, "DISTRICT_SUPERVISOR", "tenant.a", null))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.contexts[*].boundaryRoots[*].code", contains("BND_DISTRICT_A2")));
    }

    @Test
    void responseHasTheShapeOfTheContractExample() throws Exception {
        String body = search(request(NATIONAL, "NATIONAL_SUPERVISOR", "tenant.a", "CTX-A"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        JsonNode actual = json.readTree(body);
        JsonNode example = json.valueToTree(ReportServiceApplicationTests.responseExample("/meta/context/_search", "myContexts"));
        assertThat(fields(actual.get("contexts").get(0), "")).isEqualTo(fields(example.get("contexts").get(0), ""));
        assertThat(fields(actual.get("ResponseInfo"), "")).containsAll(fields(example.get("ResponseInfo"), ""));
        assertThat(fields(actual, "")).containsAll(fields(example, ""));
    }

    static Set<String> fields(JsonNode node, String prefix) {
        Set<String> fields = new TreeSet<>();
        if (node.isArray() && !node.isEmpty()) {
            fields.addAll(fields(node.get(0), prefix + "[]"));
        }
        if (node.isObject()) {
            for (String name : node.propertyNames()) {
                fields.add(prefix + "." + name);
                fields.addAll(fields(node.get(name), prefix + "." + name));
            }
        }
        return fields;
    }

    @Test
    void pageOfContexts() throws Exception {
        Map<String, Object> body = request(NATIONAL, "NATIONAL_SUPERVISOR", "tenant.a", null);
        body.put("limit", 1);
        body.put("offset", 1);
        search(body).andExpect(status().isOk())
                .andExpect(jsonPath("$.totalCount").value(2))
                .andExpect(jsonPath("$.contexts[*].contextId", contains("CTX-B")));
        body.put("limit", 0);
        search(body).andExpect(status().isBadRequest()).andExpect(jsonPath("$.Errors[0].code").value("INVALID_REQUEST"));
    }

    @Test
    void userWithoutAssignmentsGetsNoContexts() throws Exception {
        search(request(NO_ASSIGNMENT, "NATIONAL_SUPERVISOR", "tenant.a", null))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalCount").value(0))
                .andExpect(jsonPath("$.contexts").isEmpty());
    }

    @Test
    void deniedCallsAnswerScopeDenied() throws Exception {
        assertForbidden(search(request(NO_ASSIGNMENT, "NATIONAL_SUPERVISOR", "tenant.a", "CTX-A")), "SCOPE_DENIED");
        search(request(NO_ASSIGNMENT, "NATIONAL_SUPERVISOR", "tenant.a", "CTX-A"))
                .andExpect(jsonPath("$.Errors[0].params.contextId").value("CTX-A"));
        assertForbidden(search(request(DISTRICT_A1, "DISTRIBUTOR", "tenant.a", "CTX-A")), "SCOPE_DENIED");
        assertForbidden(search(request(DISTRICT_A1, "DISTRICT_SUPERVISOR", "tenant.a", "CTX-B")), "SCOPE_DENIED");
        assertForbidden(search(request(DISTRICT_A1, "DISTRICT_SUPERVISOR", "tenant.b", "CTX-A")), "SCOPE_DENIED");
        assertForbidden(search(request(null, null, "tenant.a", "CTX-A")), "SCOPE_DENIED");
    }

    @Test
    void otherMetaOperationsAreNotBuiltYet() throws Exception {
        mvc.perform(post("/report-service/v1/meta/datasets/_search").contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(ReportServiceApplicationTests.requestExample("/meta/datasets/_search", null))))
                .andExpect(status().isNotImplemented());
    }
}
