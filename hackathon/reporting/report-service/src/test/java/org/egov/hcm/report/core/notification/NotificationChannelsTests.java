package org.egov.hcm.report.core.notification;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Duration;
import java.util.List;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.store.NotificationRepository.Notification;
import org.junit.jupiter.api.Test;

class NotificationChannelsTests {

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
    void enabledChannelsAreFoundByCode() {
        InAppChannel inApp = new InAppChannel();
        NotificationChannel sms = channel("SMS");
        NotificationChannels channels = new NotificationChannels(List.of(inApp, sms), settings("IN_APP", "SMS"));
        assertThat(channels.get("IN_APP")).isSameAs(inApp);
        assertThat(channels.get("SMS")).isSameAs(sms);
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
