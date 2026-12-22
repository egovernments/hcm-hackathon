package org.egov.calendar.service.notify;

import lombok.RequiredArgsConstructor;
import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.domain.StoredCampaign;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.repository.AreaRepository;
import org.egov.calendar.repository.CampaignRepository;
import org.egov.calendar.repository.EmailRepository;
import org.egov.calendar.repository.SubscriptionRepository;
import org.egov.calendar.repository.SubscriptionRepository.Subscription;
import org.egov.calendar.service.TelemetryService;
import org.egov.calendar.service.area.AreaNames;
import org.egov.calendar.service.area.AreaService;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Signing up for emails about a place, confirming by email, unsubscribing, and an owner stopping emails about
 * their campaign. A sign-up only starts after the link in the confirmation email is used, so nobody can sign
 * someone else up. Answers never say whether an address is already signed up.
 */
@Service
@RequiredArgsConstructor
public class SubscriptionService {

    private static final long TEN_MINUTES = 10 * 60_000L;
    private static final long DAY = 24 * 3_600_000L;

    private final SubscriptionRepository subscriptions;
    private final EmailRepository emails;
    private final AreaRepository areas;
    private final AreaService areaService;
    private final CampaignRepository campaigns;
    private final EmailOutbox outbox;
    private final EmailTokens tokens;
    private final TelemetryService telemetry;
    private final CalendarProperties properties;
    private final org.egov.calendar.service.audit.AuditLog auditLog;

    /** A place someone signed up for: its key (area key or HCM code) and how it is shown. */
    public record Place(String key, String name) {
    }

    /**
     * Starts a sign-up and sends the confirmation link. Always answers the same way, whether or not an email was
     * written (already confirmed, asked a moment ago, or too many today).
     */
    @Transactional
    public void subscribe(String email, String area) {
        Map<String, String> errors = new LinkedHashMap<>();
        if (!EmailTokens.looksLikeEmail(email)) {
            errors.put(ErrorCodes.INVALID_EMAIL, "Subscription.email must be an email address (at most 320 characters)");
        }
        if (!StringUtils.hasText(area) || area.length() > 1000) {
            errors.put(ErrorCodes.INVALID_AREA_CODE, "Subscription.area is required: a name path such as "
                    + "Nigeria/Plateau/Jos North, or an HCM boundary code");
        }
        if (!errors.isEmpty()) {
            throw new CustomException(errors);
        }
        String to = EmailTokens.normalise(email);
        Place place = place(area);
        long now = System.currentTimeMillis();
        var existing = subscriptions.find(to, place.key());
        if (existing.isPresent() && (existing.get().verified() || (existing.get().verifyExpires() != null
                && existing.get().verifyExpires() - hours() + TEN_MINUTES > now))) {
            return;
        }
        if (emails.countVerifySince(to, now - DAY) >= properties.getMail().getMaxVerifyEmailsPerDay()) {
            return;
        }
        String token = EmailTokens.random();
        subscriptions.saveUnverified(to, place.key(), place.name(), EmailTokens.sha256(token), now + hours(), now);
        outbox.write(NotificationService.KIND_VERIFY, to,
                EmailComposer.confirm(place.name(), outbox.link("/v1/subscriptions/_confirm?token=" + token),
                        properties.getMail().getVerifyHours()),
                null, null, null, scope(place.key()));
    }

    /** The place a person typed: a name path (checked against the area list) or an HCM code. */
    Place place(String area) {
        String given = area.trim();
        if (given.contains("/") || !given.equals(given.toUpperCase(java.util.Locale.ROOT)) || given.contains(" ")) {
            List<String> names = Arrays.stream(given.split("/")).map(String::trim).filter(s -> !s.isEmpty()).toList();
            AreaRepository.AreaRow row = areaService.resolvePath(names);
            return new Place(row.key(), row.displayPath());
        }
        List<AreaRepository.AreaRow> byCode = areas.findByCodeAnyHierarchy(given);
        if (byCode.size() == 1) {
            return new Place(byCode.get(0).key(), byCode.get(0).displayPath());
        }
        if (byCode.isEmpty() && campaigns.boundaryCodeExists(given)) {
            return new Place(given, given);
        }
        throw new CustomException(byCode.isEmpty() ? ErrorCodes.AREA_NOT_FOUND : ErrorCodes.AREA_AMBIGUOUS,
                byCode.isEmpty() ? "No area or campaign uses the code " + given
                        : "The code " + given + " is used by more than one area; give the name path instead",
                byCode.isEmpty() ? HttpStatus.NOT_FOUND : HttpStatus.BAD_REQUEST);
    }

    /** The place of a confirmation link, or null when the link is wrong or expired. */
    public Subscription forConfirm(String token) {
        if (!StringUtils.hasText(token) || token.length() > 200) {
            return null;
        }
        return subscriptions.findByVerifyHash(EmailTokens.sha256(token))
                .filter(s -> s.verifyExpires() != null && s.verifyExpires() > System.currentTimeMillis())
                .orElse(null);
    }

    @Transactional
    public Subscription confirm(String token) {
        Subscription s = forConfirm(token);
        if (s != null) {
            subscriptions.markVerified(s.id(), System.currentTimeMillis());
            telemetry.record(scope(s.place()), TelemetryService.SUBSCRIBED, null, null, null, Map.of());
            // the place only: never the address
            auditLog.record(org.egov.calendar.service.audit.AuditLog.SUBSCRIPTION, s.id().toString(),
                    org.egov.calendar.service.audit.AuditLog.CONFIRMED, Map.of("place", Map.of("to", s.place())),
                    org.egov.calendar.service.audit.Actor.emailLink(), null, scopeKey(s.place()));
        }
        return s;
    }

    /** Whether an unsubscribe link was made by this service (the sign-up may already be gone). */
    public boolean validUnsubscribeLink(String id, String token) {
        UUID uuid = uuid(id);
        return uuid != null && tokens.verify("unsubscribe", uuid.toString(), token);
    }

    /** The sign-up of an unsubscribe link, or null when the link is wrong or it is already gone. */
    public Subscription forUnsubscribe(String id, String token) {
        UUID uuid = uuid(id);
        if (uuid == null || !tokens.verify("unsubscribe", uuid.toString(), token)) {
            return null;
        }
        return subscriptions.findById(uuid).orElse(null);
    }

    @Transactional
    public Subscription unsubscribe(String id, String token) {
        Subscription s = forUnsubscribe(id, token);
        if (s != null && subscriptions.delete(s.id())) {
            telemetry.record(scope(s.place()), TelemetryService.UNSUBSCRIBED, null, null, null, Map.of());
            auditLog.record(org.egov.calendar.service.audit.AuditLog.SUBSCRIPTION, s.id().toString(),
                    org.egov.calendar.service.audit.AuditLog.UNSUBSCRIBED, Map.of("place", Map.of("from", s.place())),
                    org.egov.calendar.service.audit.Actor.emailLink(), null, scopeKey(s.place()));
        }
        return s;
    }

    /** The campaign of a "stop emails" link, or null when the link is wrong. */
    public StoredCampaign forStopOwnerEmails(String id, String token) {
        UUID uuid = uuid(id);
        if (uuid == null || !tokens.verify("owner", uuid.toString(), token)) {
            return null;
        }
        return campaigns.findById(uuid);
    }

    @Transactional
    public StoredCampaign stopOwnerEmails(String id, String token) {
        StoredCampaign c = forStopOwnerEmails(id, token);
        if (c != null && !c.isOwnerEmailOptout()) {
            campaigns.stopOwnerEmails(c.getId());
            auditLog.record(org.egov.calendar.service.audit.AuditLog.CAMPAIGN, c.getId().toString(),
                    org.egov.calendar.service.audit.AuditLog.OWNER_EMAILS_STOPPED,
                    Map.of("ownerEmailsStopped", org.egov.calendar.service.audit.CampaignDiff.fromTo(false, true)),
                    org.egov.calendar.service.audit.Actor.emailLink(), c.getSourceSystem(), c.getCountryKey());
            telemetry.record(TelemetryService.scope(c.getCountryKey()), TelemetryService.OWNER_EMAILS_STOPPED, c.getId(),
                    null, null, Map.of());
        }
        return c;
    }

    private long hours() {
        return properties.getMail().getVerifyHours() * 3_600_000L;
    }

    private static String scope(String place) {
        return TelemetryService.scope(scopeKey(place));
    }

    /** The country of a place (an area key's first part, or a lone country key); null for an HCM code. */
    private static String scopeKey(String place) {
        return place != null && place.contains("/") ? AreaNames.countryKey(place)
                : place != null && !place.equals(place.toUpperCase(java.util.Locale.ROOT)) ? place : null;
    }

    private static UUID uuid(String s) {
        try {
            return s == null ? null : UUID.fromString(s.trim());
        } catch (IllegalArgumentException e) {
            return null;
        }
    }
}
