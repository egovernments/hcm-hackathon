package org.egov.hcm.report.core.notification;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Duration;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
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
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;

@SpringBootTest(properties = {"report.notifications.channels=IN_APP,EMAIL,SMS", "report.notifications.retry.attempts=3",
        "report.notifications.retry.initial-delay=1ms"})
@Import(TestContainersConfig.class)
@ExtendWith(OutputCaptureExtension.class)
class NotificationChannelsTests {

    static final String TITLE = "HCM_NOTIFY_REPORT_READY_TITLE";
    static final String TEXT = "Synthetic text that is never logged.";

    @TestConfiguration(proxyBeanMethods = false)
    static class FailingSmsConfig {

        @Bean
        FailingChannel failingSms() {
            return new FailingChannel();
        }
    }

    static class FailingChannel implements NotificationChannel {

        final AtomicInteger calls = new AtomicInteger();

        @Override
        public String code() {
            return "SMS";
        }

        @Override
        public String send(Notification notification) {
            calls.incrementAndGet();
            throw new IllegalStateException("synthetic channel failure");
        }
    }

    @Autowired
    NotificationService service;

    @Autowired
    NotificationRepository notifications;

    @Autowired
    FailingChannel sms;

    final String tenant = "t" + UUID.randomUUID().toString().replace("-", "");
    final UUID me = UUID.randomUUID();

    static NotificationService.Settings settings(String... channels) {
        return new NotificationService.Settings(List.of(channels), 500,
                new NotificationService.Settings.Retry(3, Duration.ofMillis(1), 1.0));
    }

    static NotificationChannel channel(String code) {
        return new NotificationChannel() {
            @Override
            public String code() {
                return code;
            }

            @Override
            public String send(Notification notification) {
                return "SENT";
            }
        };
    }

    @Test
    void aFailingChannelIsRecordedAndTheOtherChannelsStillGoOut(CapturedOutput output) {
        ObjectRef run = new ObjectRef("REPORT_RUN", UUID.randomUUID());
        int before = sms.calls.get();

        Delivery delivery = service.notify(tenant, List.of(me), "REPORT_READY", TITLE, TEXT, run, List.of("SMS", "EMAIL")).getFirst();

        List<ChannelStatus> expected = List.of(new ChannelStatus("IN_APP", "SENT", null),
                new ChannelStatus("SMS", "FAILED", "NOTIFICATION_FAILED"), new ChannelStatus("EMAIL", "LOGGED", null));
        assertThat(delivery.created()).isTrue();
        assertThat(delivery.channels()).isEqualTo(expected);
        assertThat(sms.calls.get() - before).isEqualTo(3);
        List<Notification> feed = notifications.search(new Query(tenant, me, true, null, null, 10, 0)).items();
        assertThat(feed).extracting(Notification::id).containsExactly(delivery.notificationId());
        assertThat(feed.getFirst().channels()).isEqualTo(expected);

        assertThat(output).contains("notification logged channel=EMAIL notificationId=" + delivery.notificationId() + " tenant=" + tenant
                + " eventType=REPORT_READY titleCode=" + TITLE + " objectType=REPORT_RUN objectId=" + run.id());
        assertThat(output).contains("notification channel failed notificationId=" + delivery.notificationId() + " tenant=" + tenant
                + " channel=SMS code=NOTIFICATION_FAILED");
        assertThat(output.getAll()).doesNotContain(TEXT).doesNotContain(me.toString());
    }

    @Test
    void aRepeatedEventIsNotSentAgain(CapturedOutput output) {
        ObjectRef run = new ObjectRef("REPORT_RUN", UUID.randomUUID());
        Delivery first = service.notify(tenant, List.of(me), "REPORT_SHARED", TITLE, TEXT, run, List.of("EMAIL", "SMS")).getFirst();
        int calls = sms.calls.get();
        int logged = output.getAll().split("channel=EMAIL notificationId=" + first.notificationId(), -1).length;

        Delivery again = service.notify(tenant, List.of(me), "REPORT_SHARED", TITLE, TEXT, run, List.of("EMAIL", "SMS")).getFirst();

        assertThat(again.created()).isFalse();
        assertThat(again.notificationId()).isEqualTo(first.notificationId());
        assertThat(again.channels()).isEqualTo(first.channels());
        assertThat(sms.calls.get()).isEqualTo(calls);
        assertThat(output.getAll().split("channel=EMAIL notificationId=" + first.notificationId(), -1).length).isEqualTo(logged);
    }

    @Test
    void aResendUsesOnlyTheChannelsThatFailedOrAreNew() {
        ObjectRef run = new ObjectRef("REPORT_RUN", UUID.randomUUID());
        UUID id = service.notify(tenant, List.of(me), "REPORT_SHARED", TITLE, TEXT, run, null).getFirst().notificationId();
        notifications.recordChannels(id, tenant, List.of(new ChannelStatus("IN_APP", "SENT", null),
                new ChannelStatus("EMAIL", "FAILED", "NOTIFICATION_FAILED")));
        Delivery again = service.notify(tenant, List.of(me), "REPORT_SHARED", TITLE, TEXT, run, "", List.of("EMAIL"), true).getFirst();
        assertThat(again.channels()).extracting(ChannelStatus::status).containsExactly("SENT", "LOGGED");
        assertThat(notifications.search(new Query(tenant, me, false, null, null, 10, 0)).items().getFirst().channels())
                .isEqualTo(again.channels());
    }

    @Test
    void inAppIsAlwaysSentFirst() {
        Delivery delivery = service.notify(tenant, List.of(me), "INSIGHT", "HCM_NOTIFY_INSIGHT_TITLE", "A new insight is ready.",
                new ObjectRef("INSIGHT", UUID.randomUUID()), List.of("EMAIL")).getFirst();
        assertThat(delivery.channels()).containsExactly(new ChannelStatus("IN_APP", "SENT", null),
                new ChannelStatus("EMAIL", "LOGGED", null));
    }

    @Test
    void enabledChannelsAreFoundByCode() {
        InAppChannel inApp = new InAppChannel();
        NotificationChannel other = channel("SMS");
        NotificationChannels channels = new NotificationChannels(List.of(inApp, other), settings("IN_APP", "SMS"));
        assertThat(channels.get("IN_APP")).isSameAs(inApp);
        assertThat(channels.get("SMS")).isSameAs(other);
    }

    @Test
    void aChannelThatIsNotEnabledIsRefused() {
        NotificationChannels channels = new NotificationChannels(List.of(new InAppChannel(), channel("SMS")), settings("IN_APP"));
        for (String code : new String[] {"SMS", "WHATSAPP", null}) {
            assertThatThrownBy(() -> channels.get(code)).isInstanceOfSatisfying(ReportException.class, e -> {
                assertThat(e.code()).isEqualTo(ErrorCode.INVALID_REQUEST);
                assertThat(e.params()).containsEntry("channel", String.valueOf(code));
            });
        }
    }

    @Test
    void twoChannelsWithOneCodeStopStartUp() {
        assertThatThrownBy(() -> new NotificationChannels(List.of(new InAppChannel(), new InAppChannel()), settings("IN_APP")))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("IN_APP");
    }

    @Test
    void anEnabledChannelWithoutABeanStopsStartUp() {
        assertThatThrownBy(() -> new NotificationChannels(List.of(new InAppChannel()), settings("IN_APP", "SMS")))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("SMS");
    }

    @Test
    void inAppMustBeEnabled() {
        assertThatThrownBy(() -> new NotificationChannels(List.of(new InAppChannel(), channel("SMS")), settings("SMS")))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("IN_APP");
    }

    @Test
    void theInAppRowIsTheEntrySoSendingReportsSent() {
        assertThat(new InAppChannel().send(null)).isEqualTo("SENT");
    }
}
