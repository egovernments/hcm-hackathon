package org.egov.hcm.report;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.egov.hcm.report.core.run.ScheduleViews;
import org.egov.hcm.report.core.scope.Identity;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.core.scope.ScopeResolver;
import org.egov.hcm.report.core.scope.TestScopes;
import org.egov.hcm.report.core.spec.SpecResolver;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.port.ConfigPort;
import org.egov.hcm.report.port.UserDirectoryPort;
import org.egov.hcm.report.store.ScheduleRepository;
import org.junit.jupiter.api.BeforeEach;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

@SpringBootTest
@AutoConfigureMockMvc
@Import(TestContainersConfig.class)
abstract class ScheduleTestSupport {

    static final String API = "/report-service/v1";
    static final String DISPATCH = "/report-service-internal/v1/internal/schedules/_dispatch";
    static final String CONTEXT = "CTX-A";
    static final Instant NOW = Instant.parse("2031-01-05T06:00:00Z");
    static final LocalDate CAMPAIGN_END = LocalDate.parse("2031-06-30");

    record Access(String role, int level, String code, LocalDate campaignEnd) {
    }

    @Autowired
    MockMvc mvc;

    @Autowired
    JsonMapper json;

    @Autowired
    JdbcClient jdbc;

    @Autowired
    ConfigPort config;

    @Autowired
    SpecResolver specs;

    @Autowired
    ScheduleRepository schedules;

    @Autowired
    ScheduleViews views;

    @Value("${report.internal.credential}")
    String credential;

    @MockitoBean
    ScopeResolver resolver;

    @MockitoBean
    Clock clock;

    @MockitoBean
    UserDirectoryPort directory;

    final String tenant = "t" + UUID.randomUUID().toString().replace("-", "");
    final Map<String, Access> access = new HashMap<>();
    final String owner = UUID.randomUUID().toString();
    final String peer = UUID.randomUUID().toString();
    final String otherDistrict = UUID.randomUUID().toString();

    @BeforeEach
    void scopes() {
        access.put(owner, new Access("NATIONAL_SUPERVISOR", 1, "BND_COUNTRY_A", CAMPAIGN_END));
        access.put(peer, new Access("NATIONAL_SUPERVISOR", 1, "BND_COUNTRY_A", CAMPAIGN_END));
        access.put(otherDistrict, new Access("DISTRICT_SUPERVISOR", 3, "BND_DISTRICT_A2", CAMPAIGN_END));
        when(clock.instant()).thenReturn(NOW);
        when(resolver.narrow(any(), any())).thenAnswer(call -> call.getArgument(0));
        when(resolver.contexts(any())).thenReturn(List.of(CONTEXT));
        when(resolver.resolve(any(), anyString())).thenAnswer(call -> scope(call.getArgument(0), call.getArgument(1)));
        when(directory.roles(anyString(), anyString())).thenAnswer(call -> {
            Access a = access.get(call.<String>getArgument(1));
            return a == null ? List.of() : List.of(a.role());
        });
    }

    ResolvedScope scope(Identity identity, String contextId) {
        Access a = access.get(identity.uuid());
        if (a == null || !identity.roles().contains(a.role()) || !CONTEXT.equals(contextId)) {
            throw new ReportException(ErrorCode.SCOPE_DENIED, "No access.", "No access.", Map.of());
        }
        return TestScopes.of(identity.tenantId(), contextId, identity.uuid(), config.role(a.role()).orElseThrow(), a.level(),
                a.campaignEnd(), a.code());
    }

    Map<String, Object> requestInfo(String user) {
        String role = access.containsKey(user) ? access.get(user).role() : "NATIONAL_SUPERVISOR";
        return Map.of("apiId", "test", "userInfo", Map.of("uuid", user, "tenantId", tenant,
                "roles", List.of(Map.of("code", role, "tenantId", tenant))));
    }

    Map<String, Object> spec(String templateCode) {
        return Map.of("tenantId", tenant, "contextId", CONTEXT, "templateCode", templateCode, "format", "CSV");
    }

    Map<String, Object> daily(String time, String timezone) {
        Map<String, Object> schedule = new LinkedHashMap<>();
        schedule.put("spec", spec("COVERAGE_BY_BOUNDARY"));
        schedule.put("type", "DAILY");
        schedule.put("parameters", Map.of("timeOfDay", time));
        schedule.put("timezone", timezone);
        schedule.put("recipients", List.of(owner));
        schedule.put("channels", List.of("IN_APP"));
        return schedule;
    }

    ResultActions call(String path, Object body) throws Exception {
        return mvc.perform(post(path).contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body)));
    }

    ResultActions create(String user, String key, Map<String, Object> schedule) throws Exception {
        return call(API + "/schedules/_create", Map.of("RequestInfo", requestInfo(user), "idempotencyKey", key, "schedule", schedule));
    }

    JsonNode created(String user, String key, Map<String, Object> schedule) throws Exception {
        return body(create(user, key, schedule).andExpect(status().isOk())).get("schedule");
    }

    ResultActions search(String user, Map<String, Object> criteria, int limit, int offset) throws Exception {
        Map<String, Object> c = new HashMap<>(criteria);
        c.put("tenantId", tenant);
        return call(API + "/schedules/_search", Map.of("RequestInfo", requestInfo(user), "criteria", c, "limit", limit, "offset", offset));
    }

    ResultActions cancel(String user, String id) throws Exception {
        return call(API + "/schedules/_cancel", Map.of("RequestInfo", requestInfo(user), "tenantId", tenant, "id", id));
    }

    JsonNode dispatch(String dueBefore) throws Exception {
        return body(mvc.perform(post(DISPATCH).header("Authorization", "Bearer " + credential)
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("RequestInfo", Map.of("apiId", "test"), "dueBefore", dueBefore, "limit", 1000))))
                .andExpect(status().isOk()));
    }

    JsonNode body(ResultActions result) throws Exception {
        return json.readTree(result.andReturn().getResponse().getContentAsString());
    }

    static List<JsonNode> dispatchedFor(JsonNode response, String scheduleId) {
        List<JsonNode> found = new ArrayList<>();
        JsonNode items = response.get("dispatched");
        for (int i = 0; i < items.size(); i++) {
            if (items.get(i).get("scheduleId").asString().equals(scheduleId)) {
                found.add(items.get(i));
            }
        }
        return found;
    }

    static boolean listed(JsonNode response, String list, String scheduleId) {
        JsonNode items = response.get(list);
        for (int i = 0; i < items.size(); i++) {
            if (items.get(i).asString().equals(scheduleId)) {
                return true;
            }
        }
        return false;
    }

    JsonNode stored(String id) {
        return json.valueToTree(views.toModel(schedules.find(UUID.fromString(id), tenant).orElseThrow()));
    }

    long runs(String scheduleId) {
        return jdbc.sql("SELECT count(*) FROM report_run WHERE schedule_id = :id").param("id", UUID.fromString(scheduleId))
                .query(Long.class).single();
    }

    long audits(String objectId, String action) {
        return jdbc.sql("SELECT count(*) FROM audit_event WHERE object_id = :id AND action = :action")
                .param("id", objectId).param("action", action).query(Long.class).single();
    }
}
