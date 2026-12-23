package org.egov.fieldwatch.alerts;

import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.kafka.KafkaException;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.stereotype.Component;

/** Hands an email to egov-notification-mail through Kafka, with the same message egov-hrms and project-factory send. */
@Component
public class EmailChannel {
    private final KafkaTemplate<String, Object> kafka;
    private final String brokers;
    private final String topic;
    private final String tenant;
    private final Duration sendTimeout;

    EmailChannel(KafkaTemplate<String, Object> kafka, @Value("${spring.kafka.bootstrap-servers}") String brokers,
                 @Value("${kafka.topics.notification.email}") String topic, FieldWatchProperties properties,
                 @Value("${fieldwatch.alerts.send-timeout}") Duration sendTimeout) {
        this.kafka = kafka;
        this.sendTimeout = sendTimeout;
        this.brokers = brokers;
        this.topic = topic;
        this.tenant = properties.tenant();
    }

    public boolean isReady() {
        return !brokers.isBlank();
    }

    /** Plain text. Returns once Kafka has stored the message, so a lost one is retried by its sender. */
    public void send(String to, String subject, String body) {
        send(to, subject, body, false);
    }

    /** The same with a formatted body, as HCM payments sends its emails. */
    public void sendHtml(String to, String subject, String html) {
        send(to, subject, html, true);
    }

    private void send(String to, String subject, String body, boolean isHtml) {
        Map<String, Object> message = Map.of(
                "requestInfo", Map.of("apiId", "fieldwatch", "ts", System.currentTimeMillis(), "msgId", UUID.randomUUID().toString()),
                "email", Map.of("emailTo", List.of(to), "subject", subject, "body", body, "tenantId", tenant, "isHTML", isHtml));
        try {
            kafka.send(topic, message).get(sendTimeout.toMillis(), TimeUnit.MILLISECONDS);
        } catch (ExecutionException | TimeoutException e) {
            throw new KafkaException("Email was not accepted", e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new KafkaException("Email was not accepted", e);
        }
    }
}
