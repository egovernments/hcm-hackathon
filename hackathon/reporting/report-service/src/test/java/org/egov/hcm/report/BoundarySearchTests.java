package org.egov.hcm.report;

import static org.hamcrest.Matchers.contains;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.core.scope.ScopeService;
import org.egov.hcm.report.core.scope.TestScopes;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.json.JsonMapper;

@SpringBootTest
@AutoConfigureMockMvc
@ContextConfiguration(initializers = AnalyticsTestStore.class)
@Import(TestContainersConfig.class)
class BoundarySearchTests {

    @Autowired
    MockMvc mvc;

    @Autowired
    JsonMapper json;

    @MockitoBean
    ScopeService scopes;

    private void scope(List<String> asked, ResolvedScope scope) {
        when(scopes.resolve(any(), eq(scope.contextId()), eq(asked), any(), any())).thenReturn(scope);
    }

    private ResultActions search(String tenant, String campaign, String parent, Object... paging) throws Exception {
        Map<String, Object> criteria = new HashMap<>(Map.of("tenantId", tenant, "contextId", campaign));
        if (parent != null) {
            criteria.put("parentCode", parent);
        }
        Map<String, Object> body = new HashMap<>(Map.of("criteria", criteria, "RequestInfo", Map.of("apiId", "test-ui",
                "userInfo", Map.of("uuid", "00000000-0000-4000-8000-000000000001", "tenantId", tenant, "roles", List.of()))));
        for (int i = 0; i < paging.length; i += 2) {
            body.put((String) paging[i], paging[i + 1]);
        }
        return mvc.perform(post("/report-service/v1/meta/boundaries/_search").contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(body)));
    }

    @Test
    void withoutAParentTheCallersRootsAreListed() throws Exception {
        scope(List.of(), TestScopes.of("north", "n0", 3, "N_D2", "N_D1"));
        search("north", "n0", null).andExpect(status().isOk())
                .andExpect(jsonPath("$.totalCount").value(2))
                .andExpect(jsonPath("$.boundaries[*].code", contains("N_D1", "N_D2")))
                .andExpect(jsonPath("$.boundaries[*].type", contains("DISTRICT", "DISTRICT")))
                .andExpect(jsonPath("$.boundaries[*].label", contains("River District", "N_D2")));
    }

    @Test
    void directChildrenOfTheParentAreListedInPages() throws Exception {
        scope(List.of("N_P1"), TestScopes.of("north", "n0", 2, "N_P1"));
        search("north", "n0", "N_P1", "limit", 1, "offset", 1).andExpect(status().isOk())
                .andExpect(jsonPath("$.totalCount").value(2))
                .andExpect(jsonPath("$.boundaries[*].code", contains("N_D2")))
                .andExpect(jsonPath("$.boundaries[*].type", contains("DISTRICT")));
        scope(List.of("N_A11"), TestScopes.of("north", "n0", 4, "N_A11"));
        search("north", "n0", "N_A11").andExpect(status().isOk()).andExpect(jsonPath("$.totalCount").value(0));
    }

    @Test
    void everyTenantSeesOnlyItsOwnTree() throws Exception {
        scope(List.of("S_LAND"), TestScopes.of("south", "s0", 1, "S_LAND"));
        search("south", "s0", "S_LAND").andExpect(jsonPath("$.boundaries[*].code", contains("S_P1", "S_P2")));
        scope(List.of("N_LAND"), TestScopes.of("south", "n0", 1, "N_LAND"));
        search("south", "n0", "N_LAND").andExpect(jsonPath("$.totalCount").value(0));
    }

    @Test
    void aParentOutsideTheScopeIsRefused() throws Exception {
        when(scopes.resolve(any(), eq("n0"), eq(List.of("N_D2")), any(), any()))
                .thenThrow(new ReportException(ErrorCode.OUT_OF_SCOPE, "outside", "outside", Map.of()));
        search("north", "n0", "N_D2").andExpect(status().isForbidden())
                .andExpect(jsonPath("$.Errors[0].code").value("OUT_OF_SCOPE"));
    }
}
