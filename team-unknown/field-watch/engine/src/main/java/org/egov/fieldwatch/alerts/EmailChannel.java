package org.egov.fieldwatch.alerts;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.stereotype.Component;

/** Sends one plain text email. Another channel, such as SMS, needs the same two methods. */
@Component
public class EmailChannel {
    private final JavaMailSender mail;
    private final String host;
    private final String from;

    EmailChannel(JavaMailSender mail, @Value("${spring.mail.host}") String host, AlertProperties properties) {
        this.mail = mail;
        this.host = host;
        this.from = properties.from();
    }

    public boolean isReady() {
        return !host.isBlank() && !from.isBlank();
    }

    public void send(String to, String subject, String body) {
        SimpleMailMessage message = new SimpleMailMessage();
        message.setFrom(from);
        message.setTo(to);
        message.setSubject(subject);
        message.setText(body);
        mail.send(message);
    }
}
