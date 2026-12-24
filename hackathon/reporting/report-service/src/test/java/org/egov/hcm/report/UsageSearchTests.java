package org.egov.hcm.report;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Instant;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import org.egov.hcm.report.store.LlmCallRepository;
import org.egov.hcm.report.store.LlmCallRepository.Call;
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
class UsageSearchTests {

    static final String SEARCH = "/report-service/v1/meta/usage/_search";
    static final String NATIONAL_ROLE = "NATIONAL_SUPERVISOR";
    static final String NATIONAL_SCOPE = "north|n0|NATIONAL_SUPERVISOR|N_LAND";

    @Autowired
    MockMvc mvc;

    @Autowired
    JsonMapper json;

    @Autowired
    LlmCallRepository calls;

    final Instant day = Instant.parse("2031-01-01T00:00:00Z").plusSeconds(86_400L * (long) (Math.random() * 3000));
    final UUID first = UUID.randomUUID();
    final UUID second = UUID.randomUUID();
    final UUID session = UUID.randomUUID();

    void seed(String tenantId, String contextId, String scopeKey, UUID user, UUID sessionId, String task, String model, long cost,
            boolean fallback, String status) {
        boolean refused = status.equals("REFUSED_QUOTA");
        calls.append(new Call(day.plusSeconds(3600), tenantId, contextId, user, scopeKey, task, sessionId, sessionId == null ? null : "msg-1",
                0, null, "model-a", model, fallback, refused ? 0 : 100, refused ? 0 : 10, refused ? 0 : 50, refused ? 0 : 5, cost,
                "test-prices-1", 7, status, refused ? "AI_QUOTA_EXCEEDED" : null, 1, 2, 3));
    }

    void seedScope() {
        seed("north", "n0", NATIONAL_SCOPE, first, session, "CHAT", "model-a", 3000, false, "OK");
        seed("north", "n0", NATIONAL_SCOPE, first, session, "CHAT", "model-a", 1000, false, "OK");
        seed("north", "n0", NATIONAL_SCOPE, second, null, "WORDING", "model-b", 5000, true, "FAILED");
        seed("north", "n0", NATIONAL_SCOPE, first, session, "CHAT", null, 0, false, "REFUSED_QUOTA");
        seed("north", "n0", "north|n0|DISTRICT_SUPERVISOR|N_D1", first, session, "CHAT", "model-a", 90_000, false, "OK");
        seed("south", "n0", NATIONAL_SCOPE, first, session, "CHAT", "model-a", 90_000, false, "OK");
        seed("north", "m0", NATIONAL_SCOPE, first, session, "CHAT", "model-a", 90_000, false, "OK");
    }

    @SuppressWarnings("unchecked")
    Map<String, Object> request(String user, String role, String groupBy, Map<String, Object> filters) {
        Map<String, Object> body = ContextSearchTests.request(user, role, "north", "n0");
        Map<String, Object> criteria = (Map<String, Object>) body.get("criteria");
        criteria.put("groupBy", groupBy);
        criteria.put("from", day.toString());
        criteria.put("to", day.plusSeconds(86_400).toString());
        criteria.putAll(filters);
        return body;
    }

    ResultActions search(String groupBy, Map<String, Object> filters) throws Exception {
        return send(request(ContextSearchTests.NATIONAL, NATIONAL_ROLE, groupBy, filters));
    }

    ResultActions send(Map<String, Object> body) throws Exception {
        return mvc.perform(post(SEARCH).contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body)));
    }

    @Test
    void totalsAreGroupedForTheCallersScopeOnlyHighestCostFirst() throws Exception {
        seedScope();
        search("USER", Map.of()).andExpect(status().isOk())
                .andExpect(jsonPath("$.totalCount").value(2))
                .andExpect(jsonPath("$.items[*].key", contains(second.toString(), first.toString())))
                .andExpect(jsonPath("$.items[0].costEstimate").value(0.005))
                .andExpect(jsonPath("$.items[0].fallbackCalls").value(1))
                .andExpect(jsonPath("$.items[0].failedCalls").value(1))
                .andExpect(jsonPath("$.items[1].calls").value(2))
                .andExpect(jsonPath("$.items[1].failedCalls").value(0))
                .andExpect(jsonPath("$.items[1].refusedCalls").value(1))
                .andExpect(jsonPath("$.items[0].refusedCalls").value(0))
                .andExpect(jsonPath("$.items[1].inputTokens").value(200))
                .andExpect(jsonPath("$.items[1].outputTokens").value(20))
                .andExpect(jsonPath("$.items[1].cacheReadTokens").value(100))
                .andExpect(jsonPath("$.items[1].cacheWriteTokens").value(10))
                .andExpect(jsonPath("$.items[1].costEstimate").value(0.004));
        search("SESSION", Map.of()).andExpect(jsonPath("$.items[*].key", contains("", session.toString())));
        search("MODEL", Map.of()).andExpect(jsonPath("$.items[*].key", contains("model-b", "model-a")));
        search("TASK", Map.of()).andExpect(jsonPath("$.items[*].key", contains("WORDING", "CHAT")));
        search("DAY", Map.of()).andExpect(jsonPath("$.items[*].key", contains(day.toString().substring(0, 10))))
                .andExpect(jsonPath("$.items[0].calls").value(3));
        search("USER", Map.of("userUuid", first.toString())).andExpect(jsonPath("$.totalCount").value(1))
                .andExpect(jsonPath("$.items[0].key").value(first.toString()));
        Map<String, Object> paged = request(ContextSearchTests.NATIONAL, NATIONAL_ROLE, "USER", Map.of());
        paged.put("limit", 1);
        paged.put("offset", 1);
        send(paged).andExpect(jsonPath("$.totalCount").value(2)).andExpect(jsonPath("$.items[*].key", contains(first.toString())));
        search("USER", Map.of("from", day.plusSeconds(7200).toString())).andExpect(jsonPath("$.totalCount").value(0));
    }

    @Test
    void roleWithoutTheAuditFeatureIsRefused() throws Exception {
        ContextSearchTests.assertForbidden(send(request(ContextSearchTests.DISTRICT_A1, "DISTRICT_SUPERVISOR", "USER", Map.of())),
                "FEATURE_NOT_ALLOWED");
        send(request(ContextSearchTests.DISTRICT_A1, "DISTRICT_SUPERVISOR", "USER", Map.of()))
                .andExpect(jsonPath("$.Errors[0].params.feature").value("AUDIT"));
    }

    @Test
    void anUnknownGroupingIsInvalid() throws Exception {
        send(request(ContextSearchTests.NATIONAL, NATIONAL_ROLE, "ROLE", Map.of())).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.Errors[0].code").value("INVALID_REQUEST"));
        Map<String, Object> body = request(ContextSearchTests.NATIONAL, NATIONAL_ROLE, "USER", Map.of());
        ((Map<?, ?>) body.get("criteria")).remove("groupBy");
        send(body).andExpect(status().isBadRequest());
    }

    @Test
    void responseHasTheShapeOfTheContractExample() throws Exception {
        seedScope();
        JsonNode actual = json.readTree(search("USER", new HashMap<>()).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        JsonNode example = json.valueToTree(ReportServiceApplicationTests.responseExample("/meta/usage/_search", "byUser"));
        assertThat(ContextSearchTests.fields(actual.get("items").get(0), "")).isEqualTo(ContextSearchTests.fields(example.get("items").get(0), ""));
        assertThat(ContextSearchTests.fields(actual, "")).containsAll(ContextSearchTests.fields(example, ""));
    }
}
