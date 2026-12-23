package org.egov.fieldwatch.alerts;

import java.time.Duration;
import org.egov.fieldwatch.TestSettings;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.time.ZoneOffset;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeoutException;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.junit.jupiter.api.Test;
import org.springframework.kafka.KafkaException;
import org.springframework.kafka.core.KafkaTemplate;

class EmailChannelErrorsTest {
    @SuppressWarnings("unchecked")
    private final KafkaTemplate<String, Object> kafka = mock(KafkaTemplate.class);

    private EmailChannel channel(String brokers) {
        return new EmailChannel(kafka, brokers, "mail", new FieldWatchProperties("", ZoneOffset.UTC, "aa", "", null, List.of(), List.of(), 0, 0, ""),
                TestSettings.get("fieldwatch.alerts.send-timeout", Duration.class));
    }

    @Test
    void aMessageKafkaDidNotStoreIsAnError() {
        when(kafka.send(eq("mail"), any())).thenReturn(CompletableFuture.failedFuture(new TimeoutException()));
        assertThatThrownBy(() -> channel("broker:9092").send("s@example.org", "Subject", "Body"))
                .isInstanceOf(KafkaException.class).hasMessageNotContaining("s@example.org");
    }

    @Test
    void staysOffUntilABrokerIsSet() {
        assertThat(channel("").isReady()).isFalse();
        assertThat(channel("broker:9092").isReady()).isTrue();
    }
}
