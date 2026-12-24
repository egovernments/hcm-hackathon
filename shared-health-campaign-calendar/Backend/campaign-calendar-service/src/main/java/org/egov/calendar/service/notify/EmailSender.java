package org.egov.calendar.service.notify;

import jakarta.mail.internet.MimeMessage;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.repository.EmailRepository;
import org.egov.calendar.repository.EmailRepository.Email;
import org.egov.calendar.repository.SubscriptionRepository;
import org.egov.calendar.service.TelemetryService;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.MimeMessageHelper;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

import java.nio.charset.StandardCharsets;
import java.util.Map;

/**
 * Sends the emails written down by {@link EmailOutbox} over SMTP, a few at a time. A failed email is tried
 * again later (1, 2, 4, ... minutes) and marked FAILED after the last try. Old emails are deleted, since they
 * hold addresses. Several copies of the service can run: each email is taken by one of them.
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class EmailSender {

    private final EmailRepository emails;
    private final SubscriptionRepository subscriptions;
    private final JavaMailSender mailSender;
    private final TransactionTemplate transactionTemplate;
    private final TelemetryService telemetry;
    private final CalendarProperties properties;

    @Scheduled(fixedDelayString = "${calendar.mail.send-every-ms:15000}", initialDelayString = "${calendar.mail.send-every-ms:15000}")
    public void sendDue() {
        if (!properties.getMail().isEnabled()) {
            return;
        }
        int sent = sendBatch();
        if (sent > 0) {
            log.info("Sent {} email(s)", sent);
        }
    }

    /** Sends one batch of due emails. Returns how many went out. */
    public int sendBatch() {
        CalendarProperties.Mail mail = properties.getMail();
        Integer sent = transactionTemplate.execute(status -> {
            long now = System.currentTimeMillis();
            int ok = 0;
            for (Email e : emails.lockDue(now, mail.getBatchSize())) {
                try {
                    mailSender.send(message(e));
                    emails.markSent(e.id(), System.currentTimeMillis());
                    telemetry.record(TelemetryService.scope(e.scope()), TelemetryService.EMAIL_SENT, null, null, null,
                            Map.of("kind", e.kind()));
                    ok++;
                } catch (Exception ex) {
                    boolean last = e.attempts() + 1 >= mail.getMaxAttempts();
                    long wait = 60_000L << Math.min(10, e.attempts());
                    emails.markFailed(e.id(), ex.getClass().getSimpleName() + ": " + ex.getMessage(), now + wait, last);
                    log.warn("Email {} ({}) not sent, try {} of {}: {}", e.id(), e.kind(), e.attempts() + 1,
                            mail.getMaxAttempts(), ex.getMessage());
                }
            }
            return ok;
        });
        return sent == null ? 0 : sent;
    }

    /** Daily: delete old emails and sign-ups that were never confirmed. */
    @Scheduled(cron = "${calendar.mail.cleanup-cron:0 15 3 * * *}", zone = "${calendar.timezone:UTC}")
    public void cleanUp() {
        long now = System.currentTimeMillis();
        int old = emails.deleteOld(now - properties.getMail().getKeepDays() * 24L * 3_600_000L);
        int expired = subscriptions.deleteExpired(now);
        log.info("Email clean-up: {} old email(s), {} unconfirmed sign-up(s) removed", old, expired);
    }

    private MimeMessage message(Email e) throws Exception {
        MimeMessage m = mailSender.createMimeMessage();
        MimeMessageHelper h = new MimeMessageHelper(m, e.attachment() != null, StandardCharsets.UTF_8.name());
        h.setFrom(properties.getMail().getFrom());
        h.setTo(e.recipient());
        if (e.replyTo() != null) {
            h.setReplyTo(e.replyTo());
        }
        h.setSubject(e.subject());
        h.setText(e.body(), false);
        if (e.attachment() != null) {
            h.addAttachment(e.attachmentName() == null ? "campaigns.ics" : e.attachmentName(),
                    new ByteArrayResource(e.attachment().getBytes(StandardCharsets.UTF_8)), "text/calendar; charset=UTF-8");
        }
        m.setHeader("Auto-Submitted", "auto-generated");
        if (e.unsubscribeUrl() != null) {
            // one-click unsubscribe (RFC 8058): mail apps POST to the link
            m.setHeader("List-Unsubscribe", "<" + e.unsubscribeUrl() + ">");
            m.setHeader("List-Unsubscribe-Post", "List-Unsubscribe=One-Click");
        }
        return m;
    }
}
