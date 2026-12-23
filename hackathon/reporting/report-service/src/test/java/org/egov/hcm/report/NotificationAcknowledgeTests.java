package org.egov.hcm.report;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.IntStream;
import org.egov.hcm.report.store.NotificationRepository;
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
class NotificationAcknowledgeTests {

    static final String ACKNOWLEDGE = "/report-service/v1/notifications/_acknowledge";
    static final Instant T0 = Instant.parse("2026-12-21T09:00:00Z");

    @Autowired
    MockMvc mvc;

    @Autowired
    JsonMapper json;

    @Autowired
    NotificationRepository notifications;

    final UUID me = UUID.randomUUID();

    UUID seed(String tenantId, UUID recipient, String eventType, Instant at) {
        return NotificationSearchTests.seed(notifications, tenantId, recipient, eventType, at);
    }

    Map<String, Object> request(UUID user, String tenantId, List<?> ids) {
        return new LinkedHashMap<>(Map.of("RequestInfo", NotificationSearchTests.requestInfo(user), "tenantId", tenantId,
                "ids", ids.stream().map(String::valueOf).toList()));
    }

    ResultActions acknowledge(Map<String, Object> body) throws Exception {
        return mvc.perform(post(ACKNOWLEDGE).contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body)));
    }

    @Test
    void marksOnlyTheCallersOwnRows() throws Exception {
        UUID mine = seed("tenant.a", me, "REPORT_READY", T0);
        UUID stillUnread = seed("tenant.a", me, "REPORT_FAILED", T0.plusSeconds(1));
        UUID someoneElse = UUID.randomUUID();
        UUID othersRow = seed("tenant.a", someoneElse, "REPORT_READY", T0);
        UUID otherTenantRow = seed("tenant.b", me, "REPORT_READY", T0);

        acknowledge(request(me, "tenant.a", List.of(mine, othersRow, otherTenantRow, UUID.randomUUID())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ResponseInfo.status").value("successful"))
                .andExpect(jsonPath("$.ResponseInfo.msgId").value("msg-test-01"))
                .andExpect(jsonPath("$.notifications[*].id", contains(mine.toString())))
                .andExpect(jsonPath("$.notifications[0].readAt").isNotEmpty());

        assertThat(notifications.unreadCount("tenant.a", me)).isEqualTo(1);
        assertThat(notifications.search(new NotificationRepository.Query("tenant.a", me, true, null, null, 10, 0)).items())
                .extracting(NotificationRepository.Notification::id).containsExactly(stillUnread);
        assertThat(notifications.unreadCount("tenant.a", someoneElse)).isEqualTo(1);
        assertThat(notifications.unreadCount("tenant.b", me)).isEqualTo(1);

        acknowledge(request(me, "tenant.a", List.of(othersRow, otherTenantRow))).andExpect(status().isOk())
                .andExpect(jsonPath("$.notifications").isEmpty());
        assertThat(notifications.unreadCount("tenant.a", someoneElse)).isEqualTo(1);
        assertThat(notifications.unreadCount("tenant.b", me)).isEqualTo(1);
    }

    @Test
    void acknowledgingTwiceKeepsTheFirstReadTime() throws Exception {
        UUID first = seed("tenant.a", me, "REPORT_READY", T0);
        UUID second = seed("tenant.a", me, "REPORT_SHARED", T0.plusSeconds(1));

        String body = acknowledge(request(me, "tenant.a", List.of(first))).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        String readAt = JsonPath.read(body, "$.notifications[0].readAt");

        acknowledge(request(me, "tenant.a", List.of(first))).andExpect(status().isOk())
                .andExpect(jsonPath("$.notifications[*].id", contains(first.toString())))
                .andExpect(jsonPath("$.notifications[0].readAt").value(readAt));

        acknowledge(request(me, "tenant.a", List.of(first, second))).andExpect(status().isOk())
                .andExpect(jsonPath("$.notifications[*].id", contains(second.toString(), first.toString())))
                .andExpect(jsonPath("$.notifications[0].readAt").isNotEmpty())
                .andExpect(jsonPath("$.notifications[1].readAt").value(readAt));
        assertThat(notifications.unreadCount("tenant.a", me)).isZero();
    }

    @Test
    void duplicateIdsReturnEachRowOnce() throws Exception {
        UUID row = seed("tenant.a", me, "REPORT_READY", T0);
        acknowledge(request(me, "tenant.a", List.of(row, row, row))).andExpect(status().isOk())
                .andExpect(jsonPath("$.notifications[*].id", contains(row.toString())));
    }

    @Test
    void noVerifiedUserOrAnotherTenantIsDenied() throws Exception {
        UUID row = seed("tenant.a", me, "REPORT_READY", T0);
        ContextSearchTests.assertForbidden(acknowledge(request(null, "tenant.a", List.of(row))), "SCOPE_DENIED");
        ContextSearchTests.assertForbidden(acknowledge(request(me, "tenant.b", List.of(row))), "SCOPE_DENIED");
        assertThat(notifications.unreadCount("tenant.a", me)).isEqualTo(1);
    }

    @Test
    void requestOutsideTheContractIsInvalid() throws Exception {
        acknowledge(request(me, "tenant.a", List.of())).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.Errors[0].code").value("INVALID_REQUEST"));
        List<UUID> tooMany = IntStream.range(0, 101).mapToObj(i -> UUID.randomUUID()).toList();
        acknowledge(request(me, "tenant.a", tooMany)).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.Errors[0].code").value("INVALID_REQUEST"));
        acknowledge(request(me, "tenant.a", List.of("not-a-uuid"))).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.Errors[0].code").value("INVALID_REQUEST"));
    }

    @Test
    void responseHasTheShapeOfTheContractExample() throws Exception {
        UUID row = seed("tenant.a", me, "REPORT_READY", T0);
        String body = acknowledge(request(me, "tenant.a", List.of(row))).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        JsonNode actual = json.readTree(body);
        JsonNode example = json.valueToTree(ReportServiceApplicationTests.responseExample("/notifications/_acknowledge", "markRead"));
        assertThat(ContextSearchTests.fields(actual.get("notifications").get(0), ""))
                .isEqualTo(ContextSearchTests.fields(example.get("notifications").get(0), ""));
        assertThat(ContextSearchTests.fields(actual, "")).containsAll(ContextSearchTests.fields(example, ""));
    }
}
