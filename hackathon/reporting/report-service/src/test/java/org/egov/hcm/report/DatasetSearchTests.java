package org.egov.hcm.report;

import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.hasItem;
import static org.hamcrest.Matchers.hasItems;
import static org.hamcrest.Matchers.not;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.json.JsonMapper;

@SpringBootTest
@AutoConfigureMockMvc
@ContextConfiguration(initializers = AnalyticsTestStore.class)
@Import(TestContainersConfig.class)
class DatasetSearchTests {

    static final String SEARCH = "/report-service/v1/meta/datasets/_search";

    @Autowired
    MockMvc mvc;

    @Autowired
    JsonMapper json;

    static Map<String, Object> request(String role, List<String> codes, Object... paging) {
        return request(TestPlatformDb.TOP_USER, role, codes, paging);
    }

    static Map<String, Object> request(String user, String role, List<String> codes, Object... paging) {
        Map<String, Object> requestInfo = new LinkedHashMap<>(Map.of("apiId", "test-ui", "ver", "1.0", "msgId", "msg-test-02"));
        if (role != null) {
            requestInfo.put("userInfo", Map.of("uuid", user, "tenantId", "north",
                    "roles", List.of(Map.of("code", role, "tenantId", "north"))));
        }
        Map<String, Object> criteria = new HashMap<>(Map.of("tenantId", "north"));
        if (codes != null) {
            criteria.put("codes", codes);
        }
        Map<String, Object> body = new LinkedHashMap<>(Map.of("RequestInfo", requestInfo, "criteria", criteria));
        for (int i = 0; i < paging.length; i += 2) {
            body.put((String) paging[i], paging[i + 1]);
        }
        return body;
    }

    ResultActions search(Map<String, Object> body) throws Exception {
        return mvc.perform(post(SEARCH).contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body)));
    }

    @Test
    void coverageDatasetShowsItsColumnsMeasuresAndFilters() throws Exception {
        search(request("NATIONAL_SUPERVISOR", List.of("coverage")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ResponseInfo.status").value("successful"))
                .andExpect(jsonPath("$.totalCount").value(1))
                .andExpect(jsonPath("$.datasets[0].code").value("coverage"))
                .andExpect(jsonPath("$.datasets[0].labelCode").value("HCM_REPORT_DATASET_COVERAGE"))
                .andExpect(jsonPath("$.datasets[0].available").value(true))
                .andExpect(jsonPath("$.datasets[0].columns[*].code",
                        contains("boundary", "cycle", "target", "reached", "quantity", "coverage_pct", "gap", "coverage_change")))
                .andExpect(jsonPath("$.datasets[0].columns[0].repeatPer").value("boundary_level"))
                .andExpect(jsonPath("$.datasets[0].columns[5].type").value("percent"))
                .andExpect(jsonPath("$.datasets[0].filters[*].code",
                        contains("campaign", "boundary", "boundary_level", "date_range", "cycle")))
                .andExpect(jsonPath("$.datasets[0].filters[4].multiple").value(true))
                .andExpect(jsonPath("$.datasets[0].filters[0].required").value(true));
    }

    @Test
    void personalDataIsFlaggedAndMaskedForRolesThatDoNotSeeIt() throws Exception {
        String holder = "$.datasets[0].columns[?(@.code == 'holder_name')]";
        search(request("NATIONAL_SUPERVISOR", List.of("stock_holder_totals")))
                .andExpect(jsonPath(holder + ".personalData", contains(true)))
                .andExpect(jsonPath(holder + ".personalDataWhen.column", contains("holder_type")))
                .andExpect(jsonPath(holder + ".personalDataWhen.is", contains("STAFF")))
                .andExpect(jsonPath(holder + ".masked", contains(true)))
                .andExpect(jsonPath("$.datasets[0].columns[?(@.code == 'received')].masked", contains(false)));
        search(request("DISTRICT_SUPERVISOR", List.of("beneficiary_delivery")))
                .andExpect(jsonPath("$.datasets[0].columns[?(@.code == 'beneficiary_name')].masked", contains(true)));
        search(request(TestPlatformDb.DISTRICT_USER, "DISTRICT_SUPERVISOR", List.of("beneficiary_delivery")))
                .andExpect(jsonPath("$.datasets[0].columns[?(@.code == 'beneficiary_name')].personalData", contains(true)))
                .andExpect(jsonPath("$.datasets[0].columns[?(@.code == 'beneficiary_name')].masked", contains(false)));
    }

    @Test
    void onlyDatasetsAndColumnsOfTheRolesTemplatesAreListed() throws Exception {
        search(request("WAREHOUSE_MANAGER", null))
                .andExpect(jsonPath("$.totalCount").value(2))
                .andExpect(jsonPath("$.datasets[*].code", contains("stock_movements", "stock_holder_totals")));
        search(request("HEALTH_FACILITY_SUPERVISOR", List.of("household")))
                .andExpect(jsonPath("$.datasets[0].columns[*].code", hasItems("household_id", "household_head_name")))
                .andExpect(jsonPath("$.datasets[0].columns[*].code", not(hasItem("household_head_mobile_number"))));
        search(request("NATIONAL_SUPERVISOR", List.of("household")))
                .andExpect(jsonPath("$.datasets[0].columns[*].code", hasItem("household_head_mobile_number")));
    }

    @Test
    void unmappedRoleGetsCoverageAndAMissingUserIsDenied() throws Exception {
        search(request("NO_SUCH_ROLE", null)).andExpect(status().isOk()).andExpect(jsonPath("$.datasets[*].code", contains("coverage")));
        search(request(null, null)).andExpect(status().isForbidden()).andExpect(jsonPath("$.Errors[0].code").value("SCOPE_DENIED"));
    }

    @Test
    void resultsArePaged() throws Exception {
        search(request("NATIONAL_SUPERVISOR", null, "limit", 2, "offset", 1))
                .andExpect(jsonPath("$.totalCount").value(9))
                .andExpect(jsonPath("$.datasets.length()").value(2))
                .andExpect(jsonPath("$.datasets[0].code").value("beneficiary_delivery"));
    }
}
