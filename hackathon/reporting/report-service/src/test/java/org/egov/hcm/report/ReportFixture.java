package org.egov.hcm.report;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.egov.hcm.report.core.scope.FakeScopes;
import org.egov.hcm.report.core.scope.ScopeResolver;
import org.egov.hcm.report.port.ConfigPort;
import org.egov.hcm.report.port.UserDirectoryPort;
import org.egov.hcm.report.port.WorkflowPort;
import org.junit.jupiter.api.BeforeEach;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

@SpringBootTest(properties = {"report.filestore.adapter=db",
        "report.config.limits-file=src/test/resources/fixtures/limits-small.json"})
@AutoConfigureMockMvc
@ContextConfiguration(initializers = AnalyticsTestStore.class)
@Import(TestContainersConfig.class)
abstract class ReportFixture {

    static final String OWNER = "00000000-0000-4000-8000-000000000101";
    static final String NATIONAL = FakeScopes.NATIONAL;
    static final String DISTRICT = FakeScopes.DISTRICT;

    @Autowired
    MockMvc mvc;

    @Autowired
    JsonMapper json;

    @Autowired
    JdbcClient jdbc;

    @Autowired
    ConfigPort config;

    @MockitoBean
    ScopeResolver scopes;

    @MockitoBean
    UserDirectoryPort directory;

    @MockitoBean
    WorkflowPort workflow;

    @BeforeEach
    void stubScopes() {
        FakeScopes.stub(scopes, config);
    }

    static Map<String, Object> spec(Object... pairs) {
        Map<String, Object> spec = new LinkedHashMap<>(Map.of("tenantId", "tenant.a", "contextId", "CTX-A",
                "templateCode", "BENEFICIARY_LIST", "format", "CSV", "sheets", List.of(Map.of("key", "data",
                        "columns", List.of("boundary", "beneficiary_id", "cycle", "beneficiary_name")))));
        for (int i = 0; i < pairs.length; i += 2) {
            spec.put((String) pairs[i], pairs[i + 1]);
        }
        return spec;
    }

    static Map<String, Object> info(String user, String role) {
        return Map.of("apiId", "test-ui", "msgId", "msg-test-01", "userInfo", Map.of("uuid", user, "tenantId", "tenant.a",
                "roles", List.of(Map.of("code", role, "tenantId", "tenant.a"))));
    }

    ResultActions call(String action, String user, String role, Map<String, Object> body) throws Exception {
        Map<String, Object> request = new HashMap<>(body);
        request.put("RequestInfo", info(user, role));
        return mvc.perform(post("/report-service/v1/reports/" + action).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(request)));
    }

    JsonNode body(ResultActions result) throws Exception {
        return json.readTree(result.andReturn().getResponse().getContentAsString());
    }
}
