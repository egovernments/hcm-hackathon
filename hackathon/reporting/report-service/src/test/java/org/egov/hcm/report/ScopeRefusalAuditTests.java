package org.egov.hcm.report;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.egov.hcm.report.core.audit.Audit;
import org.egov.hcm.report.core.scope.Identity;
import org.egov.hcm.report.core.scope.ScopeResolver;
import org.egov.hcm.report.core.scope.ScopeService;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.AuditEvent.ObjectTypeEnum;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.model.PreviewRequest;
import org.egov.hcm.report.store.AuditRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.json.JsonMapper;

@SpringBootTest
@AutoConfigureMockMvc
@ContextConfiguration(initializers = AnalyticsTestStore.class)
@Import({ScopeRefusalAuditTests.NarrowingController.class, TestContainersConfig.class})
class ScopeRefusalAuditTests {

    static final String DISTRICT_A1 = ContextSearchTests.DISTRICT_A1;
    static final String DISTRICT_ROLE = "DISTRICT_SUPERVISOR";

    @RestController
    static class NarrowingController {

        private final ScopeService scopes;

        NarrowingController(ScopeService scopes) {
            this.scopes = scopes;
        }

        @PostMapping("/test/narrow")
        void narrow(@RequestBody PreviewRequest request) {
            Identity identity = Identity.of(request.getRequestInfo(), request.getSpec().getTenantId());
            scopes.resolve(identity, request.getSpec().getContextId(), request.getSpec().getBoundaryCodes(),
                    ObjectTypeEnum.REPORT_RUN, null);
        }
    }

    @Autowired
    MockMvc mvc;

    @Autowired
    JsonMapper json;

    @Autowired
    JdbcClient jdbc;

    @Autowired
    ScopeService scopes;

    @Autowired
    ScopeResolver resolver;

    @Autowired
    PlatformTransactionManager transactions;

    ResultActions narrow(String correlationId, List<String> boundaryCodes) throws Exception {
        Map<String, Object> request = ContextSearchTests.request(DISTRICT_A1, DISTRICT_ROLE, "tenant.a", "CTX-A");
        @SuppressWarnings("unchecked")
        Map<String, Object> requestInfo = (Map<String, Object>) request.get("RequestInfo");
        if (correlationId != null) {
            requestInfo.put("correlationId", correlationId);
        }
        Map<String, Object> spec = new HashMap<>(Map.of("tenantId", "tenant.a", "contextId", "CTX-A",
                "boundaryCodes", boundaryCodes));
        return mvc.perform(post("/test/narrow").contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("RequestInfo", requestInfo, "spec", spec))));
    }

    List<Map<String, Object>> rows(String correlationId) {
        return jdbc.sql("SELECT * FROM audit_event WHERE correlation_id = :c").param("c", correlationId).query().listOfRows();
    }

    @Test
    void otherDistrictIsRefusedAndAuditedOnce() throws Exception {
        String correlationId = "corr-refusal-" + UUID.randomUUID();
        ContextSearchTests.assertForbidden(narrow(correlationId, List.of("BND_DISTRICT_A2", "BND_DISTRICT_A1")), "OUT_OF_SCOPE");
        List<Map<String, Object>> rows = rows(correlationId);
        assertThat(rows).hasSize(1);
        Map<String, Object> row = rows.getFirst();
        assertThat(row.get("tenant_id")).isEqualTo("tenant.a");
        assertThat(row.get("context_id")).isEqualTo("CTX-A");
        assertThat(row.get("actor_uuid")).isEqualTo(UUID.fromString(DISTRICT_A1));
        assertThat(row.get("role_code")).isEqualTo(DISTRICT_ROLE);
        assertThat(row.get("scope_key")).isEqualTo("tenant.a|CTX-A|DISTRICT_SUPERVISOR|BND_DISTRICT_A1");
        assertThat(row.get("action")).isEqualTo("SCOPE_REFUSED");
        assertThat(row.get("object_type")).isEqualTo("REPORT_RUN");
        assertThat(row.get("object_id")).isEqualTo("");
        assertThat(row.get("outcome")).isEqualTo("REFUSED");
        assertThat(row.get("reason_code")).isEqualTo("OUT_OF_SCOPE");
        assertThat(json.readTree(row.get("detail").toString())).isEqualTo(json.readTree("{\"boundaryCount\":2}"));
        assertThat(json.readTree(row.get("recipients").toString())).isEmpty();
    }

    @Test
    void auditRowCarriesTheCorrelationIdOfTheResponse() throws Exception {
        String sent = narrow(null, List.of("BND_DISTRICT_A2")).andExpect(status().isForbidden())
                .andReturn().getResponse().getContentAsString();
        String correlationId = json.readTree(sent).get("ResponseInfo").get("correlationId").asString();
        assertThat(rows(correlationId)).hasSize(1);
    }

    @Test
    void allowedNarrowingWritesNoRow() throws Exception {
        String correlationId = "corr-allowed-" + UUID.randomUUID();
        narrow(correlationId, List.of("BND_POST_A1_1")).andExpect(status().isOk());
        narrow(correlationId, List.of()).andExpect(status().isOk());
        assertThat(rows(correlationId)).isEmpty();
    }

    @Test
    void refusalRowSurvivesTheRollbackOfTheCallerTransaction() {
        UUID marker = UUID.randomUUID();
        Identity identity = new Identity(DISTRICT_A1, "tenant.a", List.of(DISTRICT_ROLE));
        assertThatThrownBy(() -> new TransactionTemplate(transactions).executeWithoutResult(status ->
                scopes.resolve(identity, "CTX-A", List.of("BND_DISTRICT_A2"), ObjectTypeEnum.CHAT_SESSION, marker.toString())))
                .isInstanceOfSatisfying(ReportException.class, e -> assertThat(e.code()).isEqualTo(ErrorCode.OUT_OF_SCOPE));
        assertThat(jdbc.sql("SELECT count(*) FROM audit_event WHERE object_id = :id").param("id", marker.toString())
                .query(Long.class).single()).isEqualTo(1);
    }

    @Test
    void failedAuditWriteStillRefusesWithTheOriginalError() {
        AuditRepository down = new AuditRepository(jdbc, json) {
            @Override
            public UUID append(NewEvent event) {
                throw new DataAccessResourceFailureException("store down");
            }
        };
        ScopeService service = new ScopeService(resolver, new Audit(down, json));
        Identity identity = new Identity(DISTRICT_A1, "tenant.a", List.of(DISTRICT_ROLE));
        assertThatThrownBy(() -> service.resolve(identity, "CTX-A", List.of("BND_DISTRICT_A2"), ObjectTypeEnum.REPORT_RUN, null))
                .isInstanceOfSatisfying(ReportException.class, e -> {
                    assertThat(e.code()).isEqualTo(ErrorCode.OUT_OF_SCOPE);
                    assertThat(e.getSuppressed()).hasSize(1);
                });
    }
}
