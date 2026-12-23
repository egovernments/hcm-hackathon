package org.egov.hcm.report;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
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
class InsightTests {

    static final Instant NOW = Instant.parse("2026-02-10T06:00:00Z");
    static final String API = "/report-service/v1/";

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
    final String stranger = UUID.randomUUID().toString();

    @BeforeEach
    void users() {
        jdbc.sql("DELETE FROM insight").update();
        jdbc.sql("DELETE FROM stored_spec").update();
        when(clock.instant()).thenReturn(NOW);
        when(directory.jurisdictions(any(), any())).thenAnswer(call -> {
            String user = call.getArgument(1);
            boolean north = "north".equals(call.getArgument(0));
            return user.equals(national) ? List.of(new Jurisdiction(north ? "N_LAND" : "BND_COUNTRY_A", "Country"))
                    : user.equals(district) ? List.of(new Jurisdiction(north ? "N_D1" : "BND_DISTRICT_A1", "LGA")) : List.of();
        });
    }

    JsonNode refresh(String tenant, String context) throws Exception {
        return json.readTree(mvc.perform(post("/report-service-internal/v1/internal/insights/_refresh")
                        .header("Authorization", "Bearer " + credential).contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("RequestInfo", Map.of("apiId", "test"), "tenantId", tenant, "contextId", context))))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
    }

    ResultActions call(String path, String user, String tenant, Map<String, Object> body) throws Exception {
        Map<String, Object> request = new HashMap<>(body);
        request.put("RequestInfo", Map.of("apiId", "test-ui", "userInfo", Map.of("uuid", user, "tenantId", tenant, "roles",
                List.of(Map.of("code", user.equals(district) ? "DISTRICT_SUPERVISOR" : "NATIONAL_SUPERVISOR", "tenantId", tenant)))));
        return mvc.perform(post(API + path).contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(request)));
    }

    JsonNode body(ResultActions result) throws Exception {
        return json.readTree(result.andReturn().getResponse().getContentAsString());
    }

    List<JsonNode> cards(String user, String tenant, String context, Map<String, Object> extra) throws Exception {
        Map<String, Object> criteria = new HashMap<>(extra);
        criteria.put("tenantId", tenant);
        criteria.put("contextId", context);
        JsonNode found = body(call("insights/_search", user, tenant, Map.of("criteria", criteria)).andExpect(status().isOk())).get("insights");
        List<JsonNode> cards = new ArrayList<>();
        found.forEach(cards::add);
        return cards;
    }

    static List<String> rules(List<JsonNode> cards) {
        return cards.stream().map(c -> c.get("rule").asString()).toList();
    }

    @Test
    void eachUserSeesTheCardsOfTheirOwnArea() throws Exception {
        assertThat(refresh("north", "n0").get("computed").asInt()).isPositive();
        JsonNode country = cards(national, "north", "n0", Map.of()).getFirst();
        assertThat(country.get("rule").asString()).isEqualTo("BOUNDARIES_BEHIND_TARGET");
        assertThat(country.get("rank").asInt()).isEqualTo(1);
        assertThat(country.get("boundaryCode").asString()).isEqualTo("N_LAND");
        JsonNode own = cards(district, "north", "n0", Map.of()).getFirst();
        assertThat(own.get("boundaryCode").asString()).isEqualTo("N_D1");
        assertThat(own.at("/values/behindCount").asInt()).isEqualTo(2);
        assertThat(own.at("/values/worstBoundaryCode").asString()).isEqualTo("N_A12");
        assertThat(cards(national, "north", "n0", Map.of("boundaryCode", "N_P1")).getFirst().at("/values/worstBoundaryCode").asString())
                .isEqualTo("N_D2");
        assertThat(body(call("insights/_search", district, "north", Map.of("criteria", Map.of("tenantId", "north", "contextId", "n0",
                "boundaryCode", "N_D2"))).andExpect(status().isForbidden())).at("/Errors/0/code").asString()).isEqualTo("OUT_OF_SCOPE");
        call("insights/_search", stranger, "north", Map.of("criteria", Map.of("tenantId", "north", "contextId", "n0"))).andExpect(status().isForbidden());
    }

    @Test
    void anAcknowledgedCardStaysUntilTheFiguresChangeAndAMutedOneIsHidden() throws Exception {
        refresh("north", "n0");
        String id = cards(district, "north", "n0", Map.of()).getFirst().get("id").asString();
        Map<String, Object> ack = Map.of("tenantId", "north", "ids", List.of(id));
        assertThat(body(call("insights/_acknowledge", district, "north", ack).andExpect(status().isOk())).at("/insights/0/acknowledged").asBoolean())
                .isTrue();
        assertThat(cards(district, "north", "n0", Map.of())).isEmpty();
        assertThat(cards(district, "north", "n0", Map.of("includeAcknowledged", true))).hasSize(1);
        refresh("north", "n0");
        assertThat(cards(district, "north", "n0", Map.of())).isEmpty();

        call("insights/_acknowledge", district, "north", Map.of("tenantId", "north", "ids", List.of(id), "mute", true)).andExpect(status().isOk());
        assertThat(cards(district, "north", "n0", Map.of("includeAcknowledged", true))).isEmpty();
        jdbc.sql("UPDATE insight SET text = 'older figures' WHERE id = :id").param("id", UUID.fromString(id)).update();
        refresh("north", "n0");
        assertThat(cards(district, "north", "n0", Map.of()).getFirst().get("id").asString()).isNotEqualTo(id);
        call("insights/_acknowledge", stranger, "north", ack).andExpect(status().isNotFound());
        assertThat(jdbc.sql("SELECT count(*) FROM audit_event WHERE object_id = :id AND action = 'INSIGHT_ACKNOWLEDGED'").param("id", id)
                .query(Long.class).single()).isEqualTo(2);
    }

    @Test
    void aCardNotRefreshedForLongIsStale() throws Exception {
        refresh("north", "n0");
        when(clock.instant()).thenReturn(NOW.plusSeconds(3 * 86400));
        assertThat(cards(national, "north", "n0", Map.of())).isEmpty();
        assertThat(cards(national, "north", "n0", Map.of("includeStale", true)).getFirst().get("stale").asBoolean()).isTrue();
    }

    @Test
    void aRunningCampaignWithoutRecentRecordsGivesStaleCards() throws Exception {
        when(clock.instant()).thenReturn(Instant.parse("2026-01-20T06:00:00Z"));
        JsonNode result = refresh("north", "n0");
        assertThat(result.get("stale").asInt()).isPositive();
        assertThat(cards(national, "north", "n0", Map.of())).isEmpty();
        assertThat(rules(cards(national, "north", "n0", Map.of("includeStale", true))))
                .containsExactly("BOUNDARIES_BEHIND_TARGET", "FORECAST_TO_TARGET");
    }

    @Test
    void stockCardsCountBalancesPerArea() throws Exception {
        refresh("tenant.a", "CTX-A");
        JsonNode card = cards(national, "tenant.a", "CTX-A", Map.of("rules", List.of("STOCK_RISK"), "boundaryCode", "BND_PROVINCE_A1")).getFirst();
        assertThat(card.at("/values/negativeCount").asInt()).isEqualTo(1);
        assertThat(card.at("/values/balanceCount").asInt()).isEqualTo(2);
    }

    @Test
    void theButtonOfACardOpensItsReportWithinTheCallersScope() throws Exception {
        refresh("north", "n0");
        JsonNode button = cards(national, "north", "n0", Map.of("boundaryCode", "N_D1")).getFirst().at("/actions/0");
        assertThat(button.get("action").asString()).isEqualTo("GENERATE_REPORT");
        Map<String, Object> spec = new HashMap<>(Map.of("tenantId", "north", "contextId", "n0", "specRef", button.get("ref").asString(), "format", "CSV"));
        JsonNode preview = body(call("reports/_preview", national, "north", Map.of("spec", spec)).andExpect(status().isOk())).at("/preview/spec");
        assertThat(preview.get("templateCode").asString()).isEqualTo("COVERAGE_BY_BOUNDARY");
        assertThat(preview.at("/boundaryCodes/0").asString()).isEqualTo("N_D1");
        assertThat(preview.get("format").asString()).isEqualTo("CSV");
        assertThat(preview.has("specRef")).isFalse();
        call("reports/_preview", district, "north", Map.of("spec", spec)).andExpect(status().isOk());

        String other = cards(national, "north", "n0", Map.of()).getFirst().at("/actions/0/ref").asString();
        spec.put("specRef", other);
        call("reports/_preview", district, "north", Map.of("spec", spec)).andExpect(status().isForbidden());
        spec.put("specRef", "unknown");
        call("reports/_preview", national, "north", Map.of("spec", spec)).andExpect(status().isBadRequest());
    }
}
