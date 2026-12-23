package org.egov.hcm.report.core.notification;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import java.util.stream.IntStream;
import org.egov.hcm.report.TestContainersConfig;
import org.egov.hcm.report.core.notification.NotificationService.Delivery;
import org.egov.hcm.report.core.notification.NotificationService.ObjectRef;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.store.NotificationRepository;
import org.egov.hcm.report.store.NotificationRepository.ChannelStatus;
import org.egov.hcm.report.store.NotificationRepository.Notification;
import org.egov.hcm.report.store.NotificationRepository.Query;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;

@SpringBootTest
@Import(TestContainersConfig.class)
class NotificationServiceTests {

    static final String TITLE = "HCM_NOTIFY_REPORT_READY_TITLE";
    static final String TEXT = "Your report is ready.";
    static final List<ChannelStatus> IN_APP_SENT = List.of(new ChannelStatus("IN_APP", "SENT", null));

    @Autowired
    NotificationService service;

    @Autowired
    NotificationRepository notifications;

    final String tenant = "t" + UUID.randomUUID().toString().replace("-", "");
    final UUID a = UUID.randomUUID();
    final UUID b = UUID.randomUUID();
    final ObjectRef run = new ObjectRef("REPORT_RUN", UUID.randomUUID());

    List<Notification> feed(UUID recipient) {
        return notifications.search(new Query(tenant, recipient, false, null, null, 10, 0)).items();
    }

    @Test
    void oneRowPerRecipientOnTheInAppChannel() {
        List<Delivery> deliveries = service.notify(tenant, List.of(a, b, a), "REPORT_READY", TITLE, TEXT, run, null);

        assertThat(deliveries).extracting(Delivery::recipient).containsExactly(a, b);
        assertThat(deliveries).allSatisfy(d -> {
            assertThat(d.created()).isTrue();
            assertThat(d.channels()).isEqualTo(IN_APP_SENT);
        });
        for (UUID recipient : List.of(a, b)) {
            List<Notification> rows = feed(recipient);
            assertThat(rows).hasSize(1);
            Notification n = rows.getFirst();
            assertThat(n.id()).isEqualTo(deliveries.get(recipient.equals(a) ? 0 : 1).notificationId());
            assertThat(n.eventType()).isEqualTo("REPORT_READY");
            assertThat(n.titleCode()).isEqualTo(TITLE);
            assertThat(n.text()).isEqualTo(TEXT);
            assertThat(n.objectType()).isEqualTo("REPORT_RUN");
            assertThat(n.objectId()).isEqualTo(run.id());
            assertThat(n.channels()).isEqualTo(IN_APP_SENT);
            assertThat(n.createdAt()).isNotNull();
            assertThat(n.readAt()).isNull();
        }
    }

    @Test
    void theSameEventSentTwiceWritesNoSecondRow() {
        List<Delivery> first = service.notify(tenant, List.of(a), "REPORT_READY", TITLE, TEXT, run, List.of("IN_APP"));
        List<Delivery> again = service.notify(tenant, List.of(a, b), "REPORT_READY", TITLE, TEXT, run, List.of("IN_APP"));

        assertThat(again.getFirst().created()).isFalse();
        assertThat(again.getFirst().notificationId()).isEqualTo(first.getFirst().notificationId());
        assertThat(again.getFirst().channels()).isEqualTo(IN_APP_SENT);
        assertThat(again.get(1).created()).isTrue();
        assertThat(feed(a)).hasSize(1);
        assertThat(feed(b)).hasSize(1);

        service.notify(tenant, List.of(a), "REPORT_FAILED", "HCM_NOTIFY_REPORT_FAILED_TITLE", "Your report failed.", run, null);
        assertThat(feed(a)).extracting(Notification::eventType).containsExactlyInAnyOrder("REPORT_READY", "REPORT_FAILED");
    }

    @Test
    void channelsDefaultToInAppWhichIsAlwaysFirstAndListedOnce() {
        assertThat(service.notify(tenant, List.of(a), "REPORT_READY", TITLE, TEXT, run, List.of()).getFirst().channels())
                .isEqualTo(IN_APP_SENT);
        assertThat(service.notify(tenant, List.of(b), "REPORT_READY", TITLE, TEXT, run, List.of("IN_APP", "IN_APP"))
                .getFirst().channels()).isEqualTo(IN_APP_SENT);
    }

    @Test
    void emailIsEnabledByDefaultAndOnlyLogged() {
        assertThat(service.notify(tenant, List.of(a), "REPORT_READY", TITLE, TEXT, run, List.of("EMAIL")).getFirst().channels())
                .containsExactly(new ChannelStatus("IN_APP", "SENT", null), new ChannelStatus("EMAIL", "LOGGED", null));
    }

    @Test
    void anInvalidSendIsRefusedBeforeAnythingIsWritten() {
        List<UUID> tooMany = new ArrayList<>(IntStream.range(0, 501).mapToObj(i -> UUID.randomUUID()).toList());
        tooMany.add(a);
        refused(() -> service.notify(" ", List.of(a), "REPORT_READY", TITLE, TEXT, run, null), "tenantId");
        refused(() -> service.notify(tenant, List.of(), "REPORT_READY", TITLE, TEXT, run, null), "recipients");
        refused(() -> service.notify(tenant, null, "REPORT_READY", TITLE, TEXT, run, null), "recipients");
        refused(() -> service.notify(tenant, Arrays.asList(a, null), "REPORT_READY", TITLE, TEXT, run, null), "recipients");
        refused(() -> service.notify(tenant, tooMany, "REPORT_READY", TITLE, TEXT, run, null), "recipients");
        refused(() -> service.notify(tenant, List.of(a), "NOT_AN_EVENT", TITLE, TEXT, run, null), "eventType");
        refused(() -> service.notify(tenant, List.of(a), null, TITLE, TEXT, run, null), "eventType");
        refused(() -> service.notify(tenant, List.of(a), "REPORT_READY", "", TEXT, run, null), "titleCode");
        refused(() -> service.notify(tenant, List.of(a), "REPORT_READY", TITLE, " ", run, null), "text");
        refused(() -> service.notify(tenant, List.of(a), "REPORT_READY", TITLE, "x".repeat(201), run, null), "text");
        refused(() -> service.notify(tenant, List.of(a), "REPORT_READY", TITLE, TEXT, null, null), "objectRef.type");
        refused(() -> service.notify(tenant, List.of(a), "REPORT_READY", TITLE, TEXT,
                new ObjectRef("CAMPAIGN", UUID.randomUUID()), null), "objectRef.type");
        refused(() -> service.notify(tenant, List.of(a), "REPORT_READY", TITLE, TEXT, new ObjectRef("REPORT_RUN", null), null),
                "objectRef.id");
        refused(() -> service.notify(tenant, List.of(a), "REPORT_READY", TITLE, TEXT, run, List.of("SMS")), "channel");
        refused(() -> service.notify(tenant, List.of(a), "REPORT_READY", TITLE, TEXT, run, Arrays.asList("IN_APP", null)), "channel");

        assertThat(feed(a)).isEmpty();
        assertThat(notifications.unreadCount(tenant, a)).isZero();
    }

    @Test
    void textIsNeverPutInTheRefusal() {
        String secret = "Synthetic text that must stay out of errors " + "x".repeat(200);
        assertThatThrownBy(() -> service.notify(tenant, List.of(a), "REPORT_READY", TITLE, secret, run, null))
                .isInstanceOfSatisfying(ReportException.class, e -> {
                    assertThat(e.params()).containsEntry("text", "TOO_LONG");
                    assertThat(e.getMessage() + e.description() + e.params()).doesNotContain("Synthetic text");
                });
    }

    static void refused(Runnable call, String field) {
        assertThatThrownBy(call::run).isInstanceOfSatisfying(ReportException.class, e -> {
            assertThat(e.code()).isEqualTo(ErrorCode.INVALID_REQUEST);
            assertThat(e.params()).containsKey(field);
        });
    }

    @Test
    void theSameEventWithAnotherKeyIsANewNotification() {
        service.notify(tenant, List.of(a), "ALERT_FIRED", TITLE, TEXT, new ObjectRef("ALERT", run.id()), "1", null, false);
        service.notify(tenant, List.of(a), "ALERT_FIRED", TITLE, TEXT, new ObjectRef("ALERT", run.id()), "2", null, false);
        List<Delivery> again = service.notify(tenant, List.of(a), "ALERT_FIRED", TITLE, TEXT, new ObjectRef("ALERT", run.id()), "2", null, false);
        assertThat(again.getFirst().created()).isFalse();
        assertThat(feed(a)).hasSize(2);
    }

    @Test
    void aResendUsesOnlyTheChannelsThatFailedOrAreNew() {
        UUID id = service.notify(tenant, List.of(a), "REPORT_SHARED", TITLE, TEXT, run, null).getFirst().notificationId();
        notifications.recordChannels(id, tenant, List.of(new ChannelStatus("IN_APP", "SENT", null),
                new ChannelStatus("EMAIL", "FAILED", "NOTIFICATION_FAILED")));
        Delivery again = service.notify(tenant, List.of(a), "REPORT_SHARED", TITLE, TEXT, run, "", List.of("EMAIL"), true).getFirst();
        assertThat(again.channels()).extracting(ChannelStatus::status).containsExactly("SENT", "LOGGED");
        assertThat(feed(a).getFirst().channels()).isEqualTo(again.channels());
    }
}
