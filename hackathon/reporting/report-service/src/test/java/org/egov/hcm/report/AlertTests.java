package org.egov.hcm.report;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Clock;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.egov.hcm.report.port.UserDirectoryPort;
import org.egov.hcm.report.port.UserDirectoryPort.Jurisdiction;
import org.egov.hcm.report.port.WorkflowPort;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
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

@SpringBootTest
@AutoConfigureMockMvc
@ContextConfiguration(initializers = AnalyticsTestStore.class)
@Import(TestContainersConfig.class)
class AlertTests {

    static final Instant RUNNING = Instant.parse("2026-01-20T06:00:00Z");

    @Autowired
    MockMvc mvc;

    @Autowired
    JsonMapper json;

    @Autowired
    JdbcClient jdbc;

    @Value("${report.internal.credential}")
    String credential;

    @MockitoBean
    Clock clock;

    @MockitoBean
    UserDirectoryPort directory;

    @MockitoBean
    WorkflowPort workflow;

    final String national = UUID.randomUUID().toString();
    final String district = UUID.randomUUID().toString();
    final String other = UUID.randomUUID().toString();

    @BeforeEach
    void users() {
        jdbc.sql("DELETE FROM alert").update();
        when(clock.instant()).thenReturn(RUNNING);
        when(directory.jurisdictions(any(), any())).thenAnswer(call -> {
            String user = call.getArgument(1);
            return user.equals(national) ? List.of(new Jurisdiction("N_LAND", "Country"))
                    : user.equals(district) ? List.of(new Jurisdiction("N_D1", "LGA"))
                    : user.equals(other) ? List.of(new Jurisdiction("N_D2", "LGA")) : List.of();
        });
        when(directory.roles(any(), any())).thenAnswer(call -> List.of(role(call.getArgument(1))));
    }

    String role(String user) {
        return user.equals(national) ? "NATIONAL_SUPERVISOR" : "DISTRICT_SUPERVISOR";
    }

    ResultActions call(String path, String user, Map<String, Object> body) throws Exception {
        Map<String, Object> request = new HashMap<>(body);
        request.put("RequestInfo", Map.of("apiId", "test-ui", "userInfo", Map.of("uuid", user, "tenantId", "north", "roles",
                List.of(Map.of("code", role(user), "tenantId", "north")))));
        return mvc.perform(post("/report-service/v1/alerts/" + path).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(request)));
    }

    JsonNode body(ResultActions result) throws Exception {
        return json.readTree(result.andReturn().getResponse().getContentAsString());
    }

    static Map<String, Object> alert(String measure, Object value, List<String> recipients) {
        return Map.of("spec", Map.of("tenantId", "north", "contextId", "n0", "templateCode", "COVERAGE_BY_BOUNDARY"), "measure", measure,
                "op", "GTE", "value", value, "recipients", recipients, "channels", List.of("IN_APP"));
    }

    String create(String user, Map<String, Object> alert) throws Exception {
        return body(call("_create", user, Map.of("idempotencyKey", "key-" + UUID.randomUUID(), "alert", alert)).andExpect(status().isOk()))
                .at("/alert/id").asString();
    }

    void refresh() throws Exception {
        mvc.perform(post("/report-service-internal/v1/internal/insights/_refresh").header("Authorization", "Bearer " + credential)
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(Map.of("RequestInfo", Map.of("apiId", "test"),
                        "tenantId", "north", "contextId", "n0")))).andExpect(status().isOk());
    }

    long told(String recipient, String alert) {
        return jdbc.sql("SELECT count(*) FROM notification WHERE recipient_uuid = :r AND object_id = :a AND event_type = 'ALERT_FIRED'")
                .param("r", UUID.fromString(recipient)).param("a", UUID.fromString(alert)).query(Long.class).single();
    }

    void threshold(String id, long value) {
        jdbc.sql("UPDATE alert SET value = :v WHERE id = :id").param("v", value).param("id", UUID.fromString(id)).update();
    }

    String state(String id) {
        return jdbc.sql("SELECT status FROM alert WHERE id = :id").param("id", UUID.fromString(id)).query(String.class).single();
    }

    @Test
    void anAlertFiresOncePerCrossing() throws Exception {
        String id = create(national, alert("reached", 1_000_000, List.of(national)));
        refresh();
        assertThat(told(national, id)).isZero();
        threshold(id, 1);
        refresh();
        assertThat(told(national, id)).isEqualTo(1);
        refresh();
        assertThat(told(national, id)).isEqualTo(1);
        threshold(id, 1_000_000);
        refresh();
        threshold(id, 1);
        refresh();
        assertThat(told(national, id)).isEqualTo(2);
        assertThat(jdbc.sql("SELECT count(*) FROM audit_event WHERE object_id = :id AND action = 'ALERT_FIRED'").param("id", id)
                .query(Long.class).single()).isEqualTo(2);
        assertThat(jdbc.sql("SELECT text FROM notification WHERE object_id = :a LIMIT 1").param("a", UUID.fromString(id))
                .query(String.class).single()).doesNotContainPattern("\\d");
    }

    @Test
    void onlyRecipientsWhoMaySeeTheAreaAreTold() throws Exception {
        String id = create(district, alert("reached", 1, List.of(district, national, other)));
        refresh();
        assertThat(told(district, id)).isEqualTo(1);
        assertThat(told(other, id)).isZero();
        String country = create(national, alert("reached", 1, List.of(district)));
        refresh();
        assertThat(told(district, country)).isZero();
    }

    @Test
    void anAlertEndsWithTheCampaignAndCanBeCancelledByItsOwnerOnly() throws Exception {
        String ending = create(national, alert("reached", 1, List.of(national)));
        String cancelled = create(national, alert("reached", 1, List.of(national)));
        call("_cancel", district, Map.of("tenantId", "north", "id", cancelled)).andExpect(status().isNotFound());
        assertThat(body(call("_cancel", national, Map.of("tenantId", "north", "id", cancelled)).andExpect(status().isOk()))
                .at("/alert/status").asString()).isEqualTo("CANCELLED");
        when(clock.instant()).thenReturn(Instant.parse("2026-02-10T06:00:00Z"));
        refresh();
        assertThat(state(ending)).isEqualTo("ENDED");
        assertThat(state(cancelled)).isEqualTo("CANCELLED");
        assertThat(told(national, ending) + told(national, cancelled)).isZero();
        call("_create", national, Map.of("idempotencyKey", "late-key-1", "alert", alert("reached", 1, List.of(national))))
                .andExpect(status().isBadRequest());
    }

    @Test
    void anOwnerWhoLostAccessGetsNothing() throws Exception {
        String id = create(national, alert("reached", 1, List.of(national)));
        doReturn(List.of()).when(directory).roles(any(), any());
        doReturn(List.of()).when(directory).jurisdictions(any(), any());
        refresh();
        assertThat(told(national, id)).isZero();
        assertThat(state(id)).isEqualTo("ACTIVE");
    }

    @Test
    void theMeasureMustBeANumberOfTheReport() throws Exception {
        for (String measure : List.of("boundary", "no_such_column")) {
            assertThat(body(call("_create", national, Map.of("idempotencyKey", "key-" + UUID.randomUUID(), "alert",
                    alert(measure, 1, List.of(national)))).andExpect(status().isBadRequest())).at("/Errors/0/code").asString())
                    .isEqualTo("INVALID_SPEC");
        }
    }

    @Test
    void aRepeatedCreateReturnsTheFirstAlertAndSearchKeepsToTheCallersArea() throws Exception {
        Map<String, Object> request = Map.of("idempotencyKey", "same-key-1", "alert", alert("reached", 5, List.of(national)));
        String first = body(call("_create", national, request).andExpect(status().isOk())).at("/alert/id").asString();
        assertThat(body(call("_create", national, request).andExpect(status().isOk())).at("/alert/id").asString()).isEqualTo(first);
        call("_create", national, Map.of("idempotencyKey", "same-key-1", "alert", alert("reached", 6, List.of(national))))
                .andExpect(status().isConflict());
        Map<String, Object> criteria = Map.of("criteria", Map.of("tenantId", "north", "status", List.of("ACTIVE")));
        assertThat(body(call("_search", national, criteria).andExpect(status().isOk())).get("totalCount").asInt()).isEqualTo(1);
        assertThat(body(call("_search", district, criteria).andExpect(status().isOk())).get("totalCount").asInt()).isZero();
    }
}
