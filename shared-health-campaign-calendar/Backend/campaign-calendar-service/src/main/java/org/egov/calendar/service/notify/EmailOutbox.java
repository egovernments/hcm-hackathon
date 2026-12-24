package org.egov.calendar.service.notify;

import lombok.RequiredArgsConstructor;
import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.repository.EmailRepository;
import org.springframework.stereotype.Component;

/**
 * Writes an email down in the caller's transaction; {@link EmailSender} sends it after the change is saved.
 * With email switched off it is written as SKIPPED, so switching email on later sends nothing old.
 */
@Component
@RequiredArgsConstructor
public class EmailOutbox {

    private final EmailRepository repository;
    private final CalendarProperties properties;

    public void write(String kind, String recipient, EmailComposer.Text text, String attachmentName, String attachment,
                      String unsubscribeUrl, String scope) {
        repository.add(kind, EmailTokens.normalise(recipient), text.subject(), text.body(), attachmentName, attachment,
                unsubscribeUrl, properties.getMail().isEnabled() ? "PENDING" : "SKIPPED", scope, System.currentTimeMillis());
    }

    /** An email whose answer goes to replyTo instead of the calendar. */
    public void writeReplyable(String kind, String recipient, String replyTo, EmailComposer.Text text, String unsubscribeUrl,
                               String scope) {
        repository.add(kind, EmailTokens.normalise(recipient), text.subject(), text.body(), null, null, unsubscribeUrl,
                properties.getMail().isEnabled() ? "PENDING" : "SKIPPED", scope, System.currentTimeMillis(), replyTo);
    }

    public boolean enabled() {
        return properties.getMail().isEnabled();
    }

    /** A link to this service, as a reader's mail app reaches it. */
    public String link(String pathAndQuery) {
        String base = properties.getMail().getPublicBaseUrl();
        return (base.endsWith("/") ? base.substring(0, base.length() - 1) : base) + pathAndQuery;
    }
}
