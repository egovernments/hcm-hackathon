package org.egov.hcm.report;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.egov.hcm.report.store.NotificationRepository;
import org.egov.hcm.report.store.NotificationRepository.ChannelStatus;
import org.egov.hcm.report.store.NotificationRepository.NewNotification;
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
class NotificationSearchTests {

    static final String SEARCH = "/report-service/v1/notifications/_search";
    static final Instant T0 = Instant.parse("2026-12-21T09:00:00Z");

    @Autowired
    MockMvc mvc;

    @Autowired
    JsonMapper json;

    @Autowired
    NotificationRepository notifications;

    final UUID me = UUID.randomUUID();

    static UUID seed(NotificationRepository repository, String tenantId, UUID recipient, String eventType, Instant at) {
        return repository.insertIfAbsent(new NewNotification(tenantId, recipient, eventType, "HCM_NOTIFY_" + eventType + "_TITLE",
                "Your report is ready.", "REPORT_RUN", UUID.randomUUID(), List.of(new ChannelStatus("IN_APP", "SENT", null)), at))
                .notification().id();
    }

    UUID seed(String eventType, Instant at) {
        return seed(notifications, "tenant.a", me, eventType, at);
    }

    static Map<String, Object> requestInfo(UUID user) {
        Map<String, Object> info = new LinkedHashMap<>(Map.of("apiId", "test-ui", "ver", "1.0", "msgId", "msg-test-01"));
        if (user != null) {
            info.put("userInfo", Map.of("uuid", user.toString(), "tenantId", "tenant.a",
                    "roles", List.of(Map.of("code", "NATIONAL_SUPERVISOR", "tenantId", "tenant.a"))));
        }
        return info;
    }

    static Map<String, Object> request(UUID user, String tenantId, Map<String, Object> filters) {
        Map<String, Object> criteria = new HashMap<>(Map.of("tenantId", tenantId));
        criteria.putAll(filters);
        return new LinkedHashMap<>(Map.of("RequestInfo", requestInfo(user), "criteria", criteria));
    }

    Map<String, Object> mine(Map<String, Object> filters) {
        return request(me, "tenant.a", filters);
    }

    ResultActions search(Map<String, Object> body) throws Exception {
        return mvc.perform(post(SEARCH).contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body)));
    }

    @Test
    void callerSeesOnlyTheirOwnRowsInTheirTenant() throws Exception {
        UUID mine = seed("REPORT_READY", T0);
        seed(notifications, "tenant.a", UUID.randomUUID(), "REPORT_READY", T0.plusSeconds(1));
        seed(notifications, "tenant.b", me, "REPORT_READY", T0.plusSeconds(2));

        search(mine(Map.of())).andExpect(status().isOk())
                .andExpect(jsonPath("$.ResponseInfo.status").value("successful"))
                .andExpect(jsonPath("$.ResponseInfo.msgId").value("msg-test-01"))
                .andExpect(jsonPath("$.totalCount").value(1))
                .andExpect(jsonPath("$.unreadCount").value(1))
                .andExpect(jsonPath("$.notifications[*].id", contains(mine.toString())))
                .andExpect(jsonPath("$.notifications[0].eventType").value("REPORT_READY"))
                .andExpect(jsonPath("$.notifications[0].titleCode").value("HCM_NOTIFY_REPORT_READY_TITLE"))
                .andExpect(jsonPath("$.notifications[0].text").value("Your report is ready."))
                .andExpect(jsonPath("$.notifications[0].objectRef.type").value("REPORT_RUN"))
                .andExpect(jsonPath("$.notifications[0].createdAt").value("2026-12-21T09:00:00Z"))
                .andExpect(jsonPath("$.notifications[0].readAt").doesNotExist())
                .andExpect(jsonPath("$.notifications[0].channels").doesNotExist());

        search(request(UUID.randomUUID(), "tenant.a", Map.of())).andExpect(status().isOk())
                .andExpect(jsonPath("$.totalCount").value(0))
                .andExpect(jsonPath("$.unreadCount").value(0))
                .andExpect(jsonPath("$.notifications").isEmpty());
    }

    @Test
    void filtersPagingAndOrderWithAnUnreadCountThatIgnoresTheFilters() throws Exception {
        UUID n0 = seed("REPORT_READY", T0);
        UUID n1 = seed("REPORT_FAILED", T0.plus(1, ChronoUnit.HOURS));
        UUID n2 = seed("REPORT_READY", T0.plus(2, ChronoUnit.HOURS));
        UUID n3 = seed("REPORT_SHARED", T0.plus(3, ChronoUnit.HOURS));
        notifications.acknowledge("tenant.a", me, List.of(n3), T0.plus(4, ChronoUnit.HOURS));

        search(mine(Map.of())).andExpect(status().isOk())
                .andExpect(jsonPath("$.totalCount").value(4))
                .andExpect(jsonPath("$.unreadCount").value(3))
                .andExpect(jsonPath("$.notifications[*].id", contains(n3.toString(), n2.toString(), n1.toString(), n0.toString())))
                .andExpect(jsonPath("$.notifications[0].readAt").value("2026-12-21T13:00:00Z"));

        search(mine(Map.of("unreadOnly", true)))
                .andExpect(jsonPath("$.totalCount").value(3))
                .andExpect(jsonPath("$.notifications[*].id", contains(n2.toString(), n1.toString(), n0.toString())));

        search(mine(Map.of("since", "2026-12-21T10:00:00Z")))
                .andExpect(jsonPath("$.totalCount").value(2))
                .andExpect(jsonPath("$.unreadCount").value(3))
                .andExpect(jsonPath("$.notifications[*].id", contains(n3.toString(), n2.toString())));

        search(mine(Map.of("eventTypes", List.of("REPORT_READY", "REPORT_FAILED"))))
                .andExpect(jsonPath("$.totalCount").value(3))
                .andExpect(jsonPath("$.notifications[*].id", contains(n2.toString(), n1.toString(), n0.toString())));

        search(mine(Map.of("unreadOnly", true, "since", "2026-12-21T09:00:00Z", "eventTypes", List.of("REPORT_READY"))))
                .andExpect(jsonPath("$.totalCount").value(1))
                .andExpect(jsonPath("$.unreadCount").value(3))
                .andExpect(jsonPath("$.notifications[*].id", contains(n2.toString())));

        search(mine(Map.of("eventTypes", List.of()))).andExpect(jsonPath("$.totalCount").value(4));

        Map<String, Object> paged = mine(Map.of());
        paged.put("limit", 2);
        paged.put("offset", 1);
        search(paged).andExpect(jsonPath("$.totalCount").value(4))
                .andExpect(jsonPath("$.unreadCount").value(3))
                .andExpect(jsonPath("$.notifications[*].id", contains(n2.toString(), n1.toString())));
    }

    @Test
    void noVerifiedUserOrAnotherTenantIsDenied() throws Exception {
        seed("REPORT_READY", T0);
        ContextSearchTests.assertForbidden(search(request(null, "tenant.a", Map.of())), "SCOPE_DENIED");
        ContextSearchTests.assertForbidden(search(request(me, "tenant.b", Map.of())), "SCOPE_DENIED");
    }

    @Test
    void requestOutsideTheContractIsInvalid() throws Exception {
        Map<String, Object> body = mine(Map.of());
        body.put("limit", 101);
        search(body).andExpect(status().isBadRequest()).andExpect(jsonPath("$.Errors[0].code").value("INVALID_REQUEST"));
        search(mine(Map.of("eventTypes", List.of("NOT_AN_EVENT")))).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.Errors[0].code").value("INVALID_REQUEST"));
    }

    @Test
    void responseHasTheShapeOfTheContractExample() throws Exception {
        seed("REPORT_SHARED", T0);
        String body = search(mine(Map.of("unreadOnly", true))).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        JsonNode actual = json.readTree(body);
        JsonNode example = json.valueToTree(ReportServiceApplicationTests.responseExample("/notifications/_search", "unreadSince"));
        assertThat(ContextSearchTests.fields(actual.get("notifications").get(0), ""))
                .isEqualTo(ContextSearchTests.fields(example.get("notifications").get(0), ""));
        assertThat(ContextSearchTests.fields(actual, "")).containsAll(ContextSearchTests.fields(example, ""));
    }
}
