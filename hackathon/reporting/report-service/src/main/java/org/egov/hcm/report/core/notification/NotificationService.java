package org.egov.hcm.report.core.notification;

import jakarta.validation.Valid;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import org.egov.hcm.report.adapter.Retries;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.Channel;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.model.NotificationEventType;
import org.egov.hcm.report.model.NotificationObjectRef;
import org.egov.hcm.report.store.NotificationRepository;
import org.egov.hcm.report.store.NotificationRepository.ChannelStatus;
import org.egov.hcm.report.store.NotificationRepository.Inserted;
import org.egov.hcm.report.store.NotificationRepository.NewNotification;
import org.egov.hcm.report.store.NotificationRepository.Notification;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.stereotype.Service;
import org.springframework.validation.annotation.Validated;

@Service
@EnableConfigurationProperties(NotificationService.Settings.class)
public class NotificationService {

    private static final Logger log = LoggerFactory.getLogger(NotificationService.class);
    private static final int TEXT_MAX_LENGTH = 200;

    @Validated
    @ConfigurationProperties("report.notifications")
    public record Settings(@NotEmpty List<@NotBlank String> channels,
                           @Min(value = 1, message = "report.notifications.max-recipients must be at least 1") int maxRecipients,
                           @Valid @NotNull Retry retry) {

        public record Retry(@Min(value = 1, message = "report.notifications.retry.attempts must be at least 1") int attempts,
                            @NotNull Duration initialDelay,
                            @DecimalMin(value = "1.0", message = "report.notifications.retry.multiplier must be at least 1.0") double multiplier) {

            @AssertTrue(message = "report.notifications.retry.initial-delay must be a positive duration")
            public boolean isInitialDelayPositive() {
                return Retries.positive(initialDelay);
            }
        }
    }

    public record ObjectRef(String type, UUID id) {
    }

    public record Delivery(UUID recipient, UUID notificationId, boolean created, List<ChannelStatus> channels) {
    }

    private final NotificationRepository repository;
    private final NotificationChannels channels;
    private final Settings settings;
    private final Retries.Runner retry;

    public NotificationService(NotificationRepository repository, NotificationChannels channels, Settings settings) {
        this.repository = repository;
        this.channels = channels;
        this.settings = settings;
        this.retry = Retries.runner(settings.retry().attempts(), settings.retry().initialDelay(), settings.retry().multiplier(),
                failure -> true, () -> new ReportException(ErrorCode.NOTIFICATION_FAILED, "Notification not sent",
                        "The channel did not take the notification", Map.of()));
    }

    public List<Delivery> notify(String tenantId, Collection<UUID> recipients, String eventType, String titleCode,
            String text, ObjectRef objectRef, List<String> channels) {
        return notify(tenantId, recipients, eventType, titleCode, text, objectRef, "", channels, false);
    }

    public List<Delivery> notify(String tenantId, Collection<UUID> recipients, String eventType, String titleCode,
            String text, ObjectRef objectRef, String eventKey, List<String> channels, boolean resend) {
        if (tenantId == null || tenantId.isBlank()) {
            throw invalid("tenantId", "MISSING", "Name the tenant of the recipients");
        }
        Set<UUID> to = recipients(recipients);
        if (!known(eventType, NotificationEventType::fromValue)) {
            throw invalid("eventType", String.valueOf(eventType), "Use an event type from the contract");
        }
        if (titleCode == null || titleCode.isBlank()) {
            throw invalid("titleCode", "MISSING", "Name the title code");
        }
        if (text == null || text.isBlank()) {
            throw invalid("text", "MISSING", "Give a short text");
        }
        if (text.length() > TEXT_MAX_LENGTH) {
            throw invalid("text", "TOO_LONG", "Shorten the text to the length the contract allows");
        }
        if (objectRef == null || !known(objectRef.type(), NotificationObjectRef.TypeEnum::fromValue)) {
            throw invalid("objectRef.type", objectRef == null ? "MISSING" : String.valueOf(objectRef.type()),
                    "Use an object type from the contract");
        }
        if (objectRef.id() == null) {
            throw invalid("objectRef.id", "MISSING", "Name the object the notification points to");
        }
        List<String> sendOn = channels(channels);
        List<ChannelStatus> pending = sendOn.stream().map(c -> new ChannelStatus(c, "PENDING", null)).toList();

        List<Delivery> deliveries = new ArrayList<>();
        for (UUID recipient : to) {
            Inserted in = repository.insertIfAbsent(new NewNotification(tenantId, recipient, eventType, titleCode, text,
                    objectRef.type(), objectRef.id(), eventKey, pending, Instant.now()));
            Notification n = in.notification();
            List<String> open = in.created() ? sendOn : !resend ? List.of() : sendOn.stream().filter(c -> unsent(n, c)).toList();
            List<ChannelStatus> statuses = n.channels();
            if (!open.isEmpty()) {
                List<ChannelStatus> sent = deliver(n, open);
                statuses = new ArrayList<>(n.channels().stream()
                        .filter(old -> sent.stream().noneMatch(s -> s.channel().equals(old.channel()))).toList());
                statuses.addAll(sent);
                repository.recordChannels(n.id(), tenantId, statuses);
            }
            deliveries.add(new Delivery(recipient, n.id(), in.created(), statuses));
        }
        return deliveries;
    }

    private static boolean unsent(Notification n, String channel) {
        return n.channels().stream().filter(s -> s.channel().equals(channel)).findFirst()
                .map(s -> "FAILED".equals(s.status())).orElse(true);
    }

    private List<ChannelStatus> deliver(Notification n, List<String> sendOn) {
        List<ChannelStatus> statuses = new ArrayList<>();
        for (String code : sendOn) {
            try {
                NotificationChannel channel = channels.get(code);
                statuses.add(new ChannelStatus(code, retry.run(() -> channel.send(n)), null));
            } catch (RuntimeException failure) {
                String cause = ErrorCode.NOTIFICATION_FAILED.getValue();
                log.warn("notification channel failed notificationId={} tenant={} channel={} code={}",
                        n.id(), n.tenantId(), code, cause);
                statuses.add(new ChannelStatus(code, "FAILED", cause));
            }
        }
        return statuses;
    }

    private Set<UUID> recipients(Collection<UUID> recipients) {
        if (recipients == null || recipients.isEmpty() || recipients.stream().anyMatch(Objects::isNull)) {
            throw invalid("recipients", "MISSING", "Name at least one recipient by uuid");
        }
        Set<UUID> distinct = new LinkedHashSet<>(recipients);
        if (distinct.size() > settings.maxRecipients()) {
            throw invalid("recipients", "TOO_MANY", "Send to fewer recipients at a time; see report.notifications.max-recipients");
        }
        return distinct;
    }

    private static List<String> channels(List<String> requested) {
        Set<String> codes = new LinkedHashSet<>();
        codes.add(InAppChannel.CODE);
        if (requested != null) {
            codes.addAll(requested);
        }
        for (String code : codes) {
            if (!known(code, Channel::fromValue)) {
                throw invalid("channel", String.valueOf(code), "Use a channel from the contract");
            }
        }
        return List.copyOf(codes);
    }

    private static boolean known(String value, Function<String, ?> fromValue) {
        try {
            fromValue.apply(value);
            return true;
        } catch (IllegalArgumentException e) {
            return false;
        }
    }

    private static ReportException invalid(String field, String value, String description) {
        return new ReportException(ErrorCode.INVALID_REQUEST, "The notification is not valid", description, Map.of(field, value));
    }
}
