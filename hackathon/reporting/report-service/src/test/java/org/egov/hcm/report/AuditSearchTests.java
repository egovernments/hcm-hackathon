package org.egov.hcm.report;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.egov.hcm.report.store.AuditRepository;
import org.egov.hcm.report.store.AuditRepository.NewEvent;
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
class AuditSearchTests {

    static final String SEARCH = "/report-service/v1/meta/audit/_search";
    static final String NATIONAL_ROLE = "NATIONAL_SUPERVISOR";
    static final String NATIONAL_SCOPE = "tenant.a|CTX-A|NATIONAL_SUPERVISOR|BND_COUNTRY_A";
    static final Instant T0 = Instant.parse("2026-12-21T09:00:00Z");

    @Autowired
    MockMvc mvc;

    @Autowired
    JsonMapper json;

    @Autowired
    AuditRepository audit;

    final UUID actor = UUID.randomUUID();

    void seed(String tenantId, String contextId, String scopeKey, String action, String objectId, Instant at,
            String outcome, String reason, List<UUID> recipients) {
        audit.append(new NewEvent(at, tenantId, contextId, actor, NATIONAL_ROLE, action, "REPORT_RUN", objectId, scopeKey,
                outcome, reason, recipients, json.readTree("{\"rows\":10}"), "corr-seed"));
    }

    void seed(String action, String objectId, Instant at) {
        seed("tenant.a", "CTX-A", NATIONAL_SCOPE, action, objectId, at, "SUCCESS", null, List.of());
    }

    @SuppressWarnings("unchecked")
    Map<String, Object> request(String user, String role, String tenantId, Map<String, Object> filters) {
        Map<String, Object> body = ContextSearchTests.request(user, role, tenantId, "CTX-A");
        ((Map<String, Object>) body.get("criteria")).putAll(filters);
        return body;
    }

    Map<String, Object> national(Map<String, Object> filters) {
        return request(ContextSearchTests.NATIONAL, NATIONAL_ROLE, "tenant.a", filters);
    }

    ResultActions search(Map<String, Object> body) throws Exception {
        return mvc.perform(post(SEARCH).contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body)));
    }

    @Test
    void nationalUserPagesAndFiltersTheirScopeNewestFirst() throws Exception {
        seed("REPORT_CREATED", "run-0", T0);
        seed("REPORT_DOWNLOADED", "run-1", T0.plus(1, ChronoUnit.HOURS));
        seed("REPORT_CREATED", "run-2", T0.plus(2, ChronoUnit.HOURS));
        seed("tenant.a", "CTX-A", NATIONAL_SCOPE, "SCOPE_REFUSED", "", T0.plus(3, ChronoUnit.HOURS), "REFUSED",
                "OUT_OF_SCOPE", List.of());
        Map<String, Object> mine = Map.of("actor", actor.toString());

        search(national(mine)).andExpect(status().isOk())
                .andExpect(jsonPath("$.ResponseInfo.status").value("successful"))
                .andExpect(jsonPath("$.ResponseInfo.msgId").value("msg-test-01"))
                .andExpect(jsonPath("$.totalCount").value(4))
                .andExpect(jsonPath("$.events[*].objectId", contains("", "run-2", "run-1", "run-0")))
                .andExpect(jsonPath("$.events[0].action").value("SCOPE_REFUSED"))
                .andExpect(jsonPath("$.events[0].outcome").value("REFUSED"))
                .andExpect(jsonPath("$.events[0].reasonCode").value("OUT_OF_SCOPE"))
                .andExpect(jsonPath("$.events[0].scopeKey").value(NATIONAL_SCOPE))
                .andExpect(jsonPath("$.events[0].actor").value(actor.toString()))
                .andExpect(jsonPath("$.events[0].detail").doesNotExist())
                .andExpect(jsonPath("$.events[0].recipients").doesNotExist());

        Map<String, Object> paged = national(mine);
        paged.put("limit", 2);
        paged.put("offset", 1);
        search(paged).andExpect(jsonPath("$.totalCount").value(4))
                .andExpect(jsonPath("$.events[*].objectId", contains("run-2", "run-1")));

        search(national(Map.of("actor", actor.toString(), "actions", List.of("REPORT_CREATED"))))
                .andExpect(jsonPath("$.totalCount").value(2))
                .andExpect(jsonPath("$.events[*].objectId", contains("run-2", "run-0")));
        search(national(Map.of("actor", actor.toString(), "objectId", "run-1")))
                .andExpect(jsonPath("$.events[*].objectId", contains("run-1")));
        search(national(Map.of("actor", actor.toString(), "from", "2026-12-21T10:00:00Z", "to", "2026-12-21T11:00:00Z")))
                .andExpect(jsonPath("$.totalCount").value(2))
                .andExpect(jsonPath("$.events[*].objectId", contains("run-2", "run-1")));
        search(national(Map.of("actor", UUID.randomUUID().toString())))
                .andExpect(jsonPath("$.totalCount").value(0))
                .andExpect(jsonPath("$.events").isEmpty());
    }

    @Test
    void anotherScopeTenantOrCampaignIsNeverReturned() throws Exception {
        String mark = UUID.randomUUID().toString();
        seed("REPORT_CREATED", "mine-" + mark, T0);
        seed("tenant.a", "CTX-A", "tenant.a|CTX-A|DISTRICT_SUPERVISOR|BND_DISTRICT_A1", "REPORT_CREATED",
                "district-" + mark, T0, "SUCCESS", null, List.of());
        seed("tenant.b", "CTX-A", NATIONAL_SCOPE, "REPORT_CREATED", "tenant-" + mark, T0, "SUCCESS", null, List.of());
        seed("tenant.a", "CTX-B", NATIONAL_SCOPE, "REPORT_CREATED", "context-" + mark, T0, "SUCCESS", null, List.of());

        search(national(Map.of("actor", actor.toString()))).andExpect(status().isOk())
                .andExpect(jsonPath("$.totalCount").value(1))
                .andExpect(jsonPath("$.events[*].objectId", contains("mine-" + mark)));
        for (String other : List.of("district-", "tenant-", "context-")) {
            search(national(Map.of("objectId", other + mark))).andExpect(jsonPath("$.totalCount").value(0));
        }
    }

    @Test
    void roleWithoutTheAuditFeatureIsRefused() throws Exception {
        ContextSearchTests.assertForbidden(search(request(ContextSearchTests.DISTRICT_A1, "DISTRICT_SUPERVISOR", "tenant.a",
                Map.of())), "FEATURE_NOT_ALLOWED");
        search(request(ContextSearchTests.DISTRICT_A1, "DISTRICT_SUPERVISOR", "tenant.a", Map.of()))
                .andExpect(jsonPath("$.ResponseInfo.msgId").value("msg-test-01"))
                .andExpect(jsonPath("$.Errors[0].message").isNotEmpty())
                .andExpect(jsonPath("$.Errors[0].params.feature").value("AUDIT"));
    }

    @Test
    void anotherTenantOrNoScopeIsDenied() throws Exception {
        ContextSearchTests.assertForbidden(search(request(ContextSearchTests.NATIONAL, NATIONAL_ROLE, "tenant.b", Map.of())),
                "SCOPE_DENIED");
        ContextSearchTests.assertForbidden(search(request(ContextSearchTests.NO_ASSIGNMENT, NATIONAL_ROLE, "tenant.a",
                Map.of())), "SCOPE_DENIED");
    }

    @Test
    void requestOutsideTheContractIsInvalid() throws Exception {
        Map<String, Object> body = national(Map.of());
        body.put("limit", 101);
        search(body).andExpect(status().isBadRequest()).andExpect(jsonPath("$.Errors[0].code").value("INVALID_REQUEST"));
        search(national(Map.of("actions", List.of("NOT_AN_ACTION")))).andExpect(status().isBadRequest());
    }

    @Test
    void responseHasTheShapeOfTheContractExample() throws Exception {
        seed("tenant.a", "CTX-A", NATIONAL_SCOPE, "REPORT_SHARED", "run-shared", T0, "SUCCESS", null,
                List.of(UUID.randomUUID(), UUID.randomUUID()));
        String body = search(national(Map.of("actor", actor.toString()))).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        JsonNode actual = json.readTree(body);
        JsonNode example = json.valueToTree(ReportServiceApplicationTests.responseExample("/meta/audit/_search", "recentEvents"));
        assertThat(ContextSearchTests.fields(actual.get("events").get(0), ""))
                .isEqualTo(ContextSearchTests.fields(example.get("events").get(0), ""));
        assertThat(ContextSearchTests.fields(actual, "")).containsAll(ContextSearchTests.fields(example, ""));
    }
}
