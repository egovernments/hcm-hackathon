package org.egov.fieldwatch;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.time.Duration;
import java.util.List;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.apache.kafka.clients.consumer.KafkaConsumer;
import org.apache.kafka.common.serialization.StringDeserializer;
import org.egov.fieldwatch.alerts.EmailChannel;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.kafka.test.EmbeddedKafkaBroker;
import org.springframework.kafka.test.context.EmbeddedKafka;
import org.springframework.kafka.test.utils.KafkaTestUtils;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/** The message must match the Email class of egov-notification-mail, field for field. */
@SpringBootTest
@EmbeddedKafka(partitions = 1, topics = EmailChannelTest.TOPIC, bootstrapServersProperty = "spring.kafka.bootstrap-servers")
class EmailChannelTest {
    static final String TOPIC = "egov.core.notification.email";

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) throws IOException {
        EmbeddedPostgres postgres = EmbeddedPostgres.start();
        registry.add("spring.datasource.url", () -> postgres.getJdbcUrl("postgres", "postgres"));
    }

    @Autowired EmailChannel email;
    @Autowired EmbeddedKafkaBroker broker;

    @Test
    void sendsTheMessageTheHcmMailServiceReads() throws IOException {
        assertThat(email.isReady()).isTrue();
        email.send("s@example.org", "Please check", "One flag");
        try (var consumer = new KafkaConsumer<>(KafkaTestUtils.consumerProps("test", "true", broker), new StringDeserializer(), new StringDeserializer())) {
            consumer.subscribe(List.of(TOPIC));
            ConsumerRecord<String, String> record = KafkaTestUtils.getSingleRecord(consumer, TOPIC, Duration.ofSeconds(15));
            JsonNode message = new ObjectMapper().readTree(record.value());
            JsonNode mail = message.get("email");
            assertThat(message.fieldNames()).toIterable().containsExactlyInAnyOrder("requestInfo", "email");
            assertThat(mail.fieldNames()).toIterable().containsExactlyInAnyOrder("emailTo", "subject", "body", "tenantId", "isHTML");
            assertThat(mail.get("emailTo").get(0).asText()).isEqualTo("s@example.org");
            assertThat(mail.get("subject").asText()).isEqualTo("Please check");
            assertThat(mail.get("isHTML").asBoolean()).isFalse();
            // Only the correlation id of the HCM services, never the name of a Java class.
            assertThat(record.headers()).allMatch(header -> header.key().equals("x-correlation-id"));

            email.sendHtml("s@example.org", "Summary", "<p>One flag</p>");
            JsonNode html = new ObjectMapper().readTree(KafkaTestUtils.getSingleRecord(consumer, TOPIC, Duration.ofSeconds(15)).value()).get("email");
            assertThat(html.get("isHTML").asBoolean()).isTrue();
            assertThat(html.get("body").asText()).isEqualTo("<p>One flag</p>");
        }
    }
}
