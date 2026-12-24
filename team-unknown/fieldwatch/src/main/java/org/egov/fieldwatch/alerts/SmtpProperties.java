package org.egov.fieldwatch.alerts;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * A mail server the engine sends to by itself, for a place where HCM's Kafka cannot be reached, such as the sandbox. Set in the environment,
 * under fieldwatch.smtp. The password goes there only.
 *
 * @param host     empty: emails go through Kafka and egov-notification-mail
 * @param port     465 is encrypted from the start, any other port switches to encryption (STARTTLS)
 * @param from     the sender's address
 * @param startTls false only for a test inbox on this computer
 * @param timeout  longest wait for each answer of the mail server
 */
@ConfigurationProperties("fieldwatch.smtp")
public record SmtpProperties(String host, int port, String username, String password, String from, boolean startTls, Duration timeout) {
    /** Without the password, because records print every value. */
    @Override
    public String toString() {
        return "SmtpProperties[host=" + host + ", port=" + port + "]";
    }
}
