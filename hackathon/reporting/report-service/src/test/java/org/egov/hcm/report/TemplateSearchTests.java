package org.egov.hcm.report;

import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.everyItem;
import static org.hamcrest.Matchers.hasItem;
import static org.hamcrest.Matchers.hasItems;
import static org.hamcrest.Matchers.is;
import static org.hamcrest.Matchers.not;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.egov.hcm.report.core.scope.ScopeResolver;
import org.egov.hcm.report.core.scope.TestScopes;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.port.ConfigPort;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.json.JsonMapper;

@SpringBootTest
@AutoConfigureMockMvc
@Import(TestContainersConfig.class)
class TemplateSearchTests {

    static final Map<String, Object> INFO = Map.of("apiId", "test-ui", "ver", "1.0", "msgId", "msg-1", "userInfo",
            Map.of("uuid", "00000000-0000-4000-8000-000000000000", "tenantId", "tenant.a", "roles", List.of()));

    @Autowired
    MockMvc mvc;

    @Autowired
    JsonMapper json;

    @Autowired
    ConfigPort config;

    @MockitoBean
    ScopeResolver resolver;

    void campaign(String contextId, String role, String type, int level) {
        when(resolver.resolve(any(), eq(contextId))).thenReturn(
                TestScopes.of("tenant.a", contextId, config.role(role).orElseThrow(), type, level, "BND_A"));
    }

    ResultActions search(Map<String, Object> criteria, Object... paging) throws Exception {
        Map<String, Object> all = new HashMap<>(criteria);
        all.put("tenantId", "tenant.a");
        Map<String, Object> body = new HashMap<>(Map.of("RequestInfo", INFO, "criteria", all));
        for (int i = 0; i < paging.length; i += 2) {
            body.put((String) paging[i], paging[i + 1]);
        }
        return call("_search", body);
    }

    ResultActions get(String code, Integer version) throws Exception {
        Map<String, Object> body = new HashMap<>(Map.of("RequestInfo", INFO, "tenantId", "tenant.a", "code", code));
        if (version != null) {
            body.put("version", version);
        }
        return call("_get", body);
    }

    ResultActions call(String action, Object body) throws Exception {
        return mvc.perform(post("/report-service/v1/templates/" + action).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(body)));
    }

    @Test
    void searchListsWhatTheRoleMayRunInTheCampaign() throws Exception {
        campaign("CTX-A", "NATIONAL_SUPERVISOR", "SMC", 1);
        search(Map.of("contextId", "CTX-A"), "limit", 100)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.templates[*].code", hasItems("COVERAGE_BY_BOUNDARY", "SMC_CHILDREN_TREATED")))
                .andExpect(jsonPath("$.templates[*].code", not(hasItem("AZM_CHILDREN_TREATED"))))
                .andExpect(jsonPath("$.templates[*].visibility", everyItem(is("SYSTEM"))))
                .andExpect(jsonPath("$.templates[?(@.code == 'SUPERVISION_CHECKLIST')].enabled", contains(false)));
        campaign("CTX-W", "WAREHOUSE_MANAGER", "SMC", 3);
        search(Map.of("contextId", "CTX-W"))
                .andExpect(jsonPath("$.templates[*].code",
                        contains("STOCK_MOVEMENTS", "STOCK_RECONCILIATION", "STOCK_TRANSACTIONS")));
    }

    @Test
    void searchFiltersAndPages() throws Exception {
        campaign("CTX-A", "NATIONAL_SUPERVISOR", "SMC", 1);
        search(Map.of("contextId", "CTX-A", "dataset", "coverage"))
                .andExpect(jsonPath("$.templates[*].code", contains("COVERAGE_BY_BOUNDARY")))
                .andExpect(jsonPath("$.templates[0].titleCode").value("HCM_REPORT_COVERAGE_BY_BOUNDARY_TITLE"));
        search(Map.of("contextId", "CTX-A", "tagCodes", List.of("HCM_REPORT_TAG_GAP")))
                .andExpect(jsonPath("$.templates[*].code", hasItem("COVERAGE_BY_BOUNDARY")));
        search(Map.of("contextId", "CTX-A", "codes", List.of("BENEFICIARY_LIST", "COVERAGE_BY_BOUNDARY")), "limit", 1, "offset", 1)
                .andExpect(jsonPath("$.totalCount").value(2))
                .andExpect(jsonPath("$.templates[*].code", contains("BENEFICIARY_LIST")));
        search(Map.of("contextId", "CTX-A", "visibility", List.of("USER"))).andExpect(jsonPath("$.totalCount").value(0));
    }

    @Test
    void withoutACampaignEveryCampaignOfTheCallerCounts() throws Exception {
        when(resolver.contexts(any())).thenReturn(List.of("CTX-NO", "CTX-W"));
        when(resolver.resolve(any(), eq("CTX-NO"))).thenThrow(denied());
        campaign("CTX-W", "WAREHOUSE_MANAGER", "SMC", 3);
        search(Map.of()).andExpect(jsonPath("$.totalCount").value(3));
        search(Map.of("contextId", "CTX-NO")).andExpect(status().isForbidden());
    }

    @Test
    void getReturnsTheResolvedTemplate() throws Exception {
        when(resolver.contexts(any())).thenReturn(List.of("CTX-A"));
        campaign("CTX-A", "NATIONAL_SUPERVISOR", "SMC", 1);
        get("COVERAGE_BY_BOUNDARY", 1).andExpect(status().isOk())
                .andExpect(jsonPath("$.template.filters", contains("campaign", "boundary", "boundary_level", "date_range", "cycle")))
                .andExpect(jsonPath("$.template.sheets[0].layout").value("aggregate"))
                .andExpect(jsonPath("$.template.sheets[0].columns", hasItem("coverage_pct")))
                .andExpect(jsonPath("$.template.formats", hasItems("XLSX", "CSV")))
                .andExpect(jsonPath("$.template.explainCode").value("HCM_REPORT_COVERAGE_BY_BOUNDARY_LOGIC"));
        get("SMC_CHILDREN_TREATED", null).andExpect(jsonPath("$.template.extends").value("BENEFICIARY_LIST"));
    }

    @Test
    void theFilterRulesOfATemplateAreSent() throws Exception {
        when(resolver.contexts(any())).thenReturn(List.of("CTX-A"));
        campaign("CTX-A", "NATIONAL_SUPERVISOR", "ITN", 1);
        get("ITN_HOUSEHOLD_DISTRIBUTION_BY_DISTRICT", null).andExpect(jsonPath("$.template.filterRules.length()").value(1))
                .andExpect(jsonPath("$.template.filterRules[0].key").value("boundary"))
                .andExpect(jsonPath("$.template.filterRules[0].required").value(true))
                .andExpect(jsonPath("$.template.filterRules[0].boundaryType").value("DISTRICT"));
        get("UNSYNCED_DEVICES", null).andExpect(jsonPath("$.template.filterRules[0].default").value(24))
                .andExpect(jsonPath("$.template.filterRules[0].required").value(false));
        get("COVERAGE_BY_BOUNDARY", null).andExpect(jsonPath("$.template.filterRules").isEmpty());
        search(Map.of("contextId", "CTX-A", "codes", List.of("BENEFICIARY_COHORT")))
                .andExpect(jsonPath("$.templates[0].filterRules[0].key").value("cycle"))
                .andExpect(jsonPath("$.templates[0].filterRules[0].mustCoverAll").value(true));
    }

    @Test
    void aTemplateTheCallerMayNotRunLooksLikeAnUnknownOne() throws Exception {
        when(resolver.contexts(any())).thenReturn(List.of("CTX-W"));
        campaign("CTX-W", "WAREHOUSE_MANAGER", "SMC", 3);
        for (String code : List.of("COVERAGE_BY_BOUNDARY", "NO_SUCH_TEMPLATE")) {
            get(code, null).andExpect(status().isNotFound())
                    .andExpect(jsonPath("$.Errors[0].code").value("NOT_FOUND"))
                    .andExpect(jsonPath("$.Errors[0].description").value("No template with this code is available to you."));
        }
        get("STOCK_MOVEMENTS", 2).andExpect(status().isNotFound());
    }

    static ReportException denied() {
        return new ReportException(ErrorCode.SCOPE_DENIED, "You have no reporting access.", "None.", Map.of());
    }
}
