package org.egov.fieldwatch.alerts;

import jakarta.mail.MessagingException;
import jakarta.mail.internet.MimeMessage;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Properties;
import org.egov.fieldwatch.auth.DemoProperties;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.springframework.boot.autoconfigure.condition.ConditionalOnExpression;
import org.springframework.context.annotation.Primary;
import org.springframework.kafka.KafkaException;
import org.springframework.mail.MailException;
import org.springframework.mail.javamail.JavaMailSenderImpl;
import org.springframework.mail.javamail.MimeMessageHelper;
import org.springframework.stereotype.Component;

/** Sends emails to a mail server itself, instead of through Kafka, when fieldwatch.smtp.host is set. */
@Primary
@Component
@ConditionalOnExpression("!'${fieldwatch.smtp.host}'.isBlank()")
public class SmtpChannel extends EmailChannel {
    /** The made-up supervisors have such an address, and no mail server delivers to it. */
    private static final String NOBODY = "@example.invalid";

    private final JavaMailSenderImpl server = new JavaMailSenderImpl();
    private final String from;
    private final String demoInbox;

    SmtpChannel(SmtpProperties settings, DemoProperties demo, FieldWatchProperties properties) {
        super(null, "", "", properties, Duration.ZERO);
        if (settings.from().isBlank()) throw new IllegalStateException("Set FIELDWATCH_SMTP_FROM, the address the emails come from");
        this.from = settings.from();
        this.demoInbox = demo.mailTo().trim();
        boolean login = !settings.username().isBlank(), fromTheStart = settings.port() == 465;
        String wait = String.valueOf(settings.timeout().toMillis());
        server.setHost(settings.host().trim());
        server.setPort(settings.port());
        if (login) {
            server.setUsername(settings.username());
            server.setPassword(settings.password());
        }
        server.setDefaultEncoding(StandardCharsets.UTF_8.name());
        Properties mail = server.getJavaMailProperties();
        mail.setProperty("mail.smtp.auth", String.valueOf(login));
        mail.setProperty("mail.smtp.ssl.enable", String.valueOf(fromTheStart));
        mail.setProperty("mail.smtp.ssl.checkserveridentity", "true");
        // Required, so a password never goes over an open line.
        mail.setProperty("mail.smtp.starttls.enable", String.valueOf(settings.startTls() && !fromTheStart));
        mail.setProperty("mail.smtp.starttls.required", String.valueOf(settings.startTls() && !fromTheStart));
        for (String step : new String[] {"connectiontimeout", "timeout", "writetimeout"}) mail.setProperty("mail.smtp." + step, wait);
    }

    @Override
    public boolean isReady() {
        return true;
    }

    @Override
    public void send(String to, String subject, String body) {
        send(to, subject, body, false);
    }

    @Override
    public void sendHtml(String to, String subject, String html) {
        send(to, subject, html, true);
    }

    private void send(String to, String subject, String body, boolean isHtml) {
        boolean nobody = to.endsWith(NOBODY);
        if (nobody && demoInbox.isEmpty()) return;
        try {
            MimeMessage message = server.createMimeMessage();
            MimeMessageHelper mail = new MimeMessageHelper(message, StandardCharsets.UTF_8.name());
            mail.setFrom(from);
            mail.setTo(nobody ? demoInbox : to);
            // One inbox stands for many people, so the subject says for whom it is.
            mail.setSubject(nobody ? "[" + to.substring(0, to.length() - NOBODY.length()) + "] " + subject : subject);
            mail.setText(body, isHtml);
            server.send(message);
        } catch (MessagingException | MailException e) {
            throw new KafkaException("Email was not accepted", e); // the senders wait and try again, as they do for Kafka
        }
    }
}
