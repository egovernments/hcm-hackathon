package org.egov.calendar.service.auth;

import lombok.RequiredArgsConstructor;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.repository.UserRepository;
import org.egov.calendar.repository.UserRepository.User;
import org.egov.calendar.service.TelemetryService;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * Google sign-in for external partners. HCM / DIGIT calls carry no calendar token and work as before; there are
 * no roles yet, so a signed-in partner can do what anyone can, and their campaigns are marked as theirs.
 */
@Service
@RequiredArgsConstructor
public class AuthService {

    private final GoogleTokenVerifier google;
    private final SessionTokens sessions;
    private final UserRepository users;
    private final TelemetryService telemetry;
    private final org.egov.calendar.service.audit.AuditLog auditLog;

    public record SignedIn(User user, SessionTokens.Issued token) {
    }

    /** Checks the Google token, keeps the partner and gives a calendar sign-in token. */
    @Transactional
    public SignedIn signIn(String googleIdToken) {
        if (!google.enabled()) {
            throw new CustomException(ErrorCodes.GOOGLE_SIGN_IN_OFF,
                    "Google sign-in is not set up on this server (GOOGLE_CLIENT_IDS)", HttpStatus.SERVICE_UNAVAILABLE);
        }
        GoogleTokenVerifier.GoogleUser g = google.verify(googleIdToken);
        if (g == null) {
            throw new CustomException(ErrorCodes.GOOGLE_TOKEN_INVALID,
                    "The Google sign-in could not be checked: sign in with Google again", HttpStatus.UNAUTHORIZED);
        }
        User user = users.signedIn(g.sub(), g.email(), trim(g.name(), 256), System.currentTimeMillis());
        boolean firstTime = user.createdTime() == user.lastLoginTime();
        telemetry.record(TelemetryService.scope(null), TelemetryService.PARTNER_SIGNED_IN, null, null, null,
                Map.of("firstTime", firstTime));
        if (firstTime) {
            // the partner's id only: never their email or name
            auditLog.record(org.egov.calendar.service.audit.AuditLog.PARTNER_USER, user.id().toString(),
                    org.egov.calendar.service.audit.AuditLog.SIGNED_UP, Map.of(),
                    org.egov.calendar.service.audit.Actor.partner(user.id(), null), null, null);
        }
        return new SignedIn(user, sessions.issue(user.id()));
    }

    /**
     * The signed-in partner, from an "Authorization: Bearer ..." header. No header, or a token that is not the
     * calendar's (for example a DIGIT token): nobody. A calendar token that is wrong or expired: 401.
     */
    public Optional<User> userFrom(String authorization) {
        if (!StringUtils.hasText(authorization) || !authorization.regionMatches(true, 0, "Bearer ", 0, 7)) {
            return Optional.empty();
        }
        SessionTokens.Reading r = sessions.read(authorization.substring(7).trim());
        if (r instanceof SessionTokens.NotOurs) {
            return Optional.empty();
        }
        if (r instanceof SessionTokens.Good good) {
            Optional<User> user = users.findById(good.userId());
            if (user.isPresent()) {
                return user;
            }
        }
        throw new CustomException(ErrorCodes.AUTH_TOKEN_INVALID,
                "The sign-in has expired or is not valid: sign in with Google again", HttpStatus.UNAUTHORIZED);
    }

    /** The signed-in partner; 401 when nobody is signed in. */
    public User required(String authorization) {
        return userFrom(authorization).orElseThrow(() -> new CustomException(ErrorCodes.SIGN_IN_REQUIRED,
                "Sign in with Google first", HttpStatus.UNAUTHORIZED));
    }

    @Transactional
    public User setOrganisation(User user, String organisation) {
        return updateProfile(user, organisation, null);
    }

    /**
     * Sets the partner's organisation, its type, or both (a field left out is kept). The type is a code of
     * {@link org.egov.calendar.domain.OrganisationType}; the screens show it in the reader's language. Every problem is
     * reported at once. The change goes into the audit log (never the email).
     */
    @Transactional
    public User updateProfile(User user, String organisation, String organisationType) {
        return updateProfile(user, organisation, organisationType, null);
    }

    /**
     * The same, with what the partner wants to use the calendar for: codes of
     * {@link org.egov.calendar.domain.PartnerUse}, at least one when given; the list replaces the saved one.
     */
    @Transactional
    public User updateProfile(User user, String organisation, String organisationType, List<String> uses) {
        Map<String, String> errors = new java.util.LinkedHashMap<>();
        if (organisation == null && organisationType == null && uses == null) {
            errors.put(ErrorCodes.INVALID_FIELD_LENGTH, "Give organisation, organisationType, uses or several of them");
        }
        List<String> useCodes = null;
        if (uses != null) {
            List<java.util.Optional<org.egov.calendar.domain.PartnerUse>> found = uses.stream()
                    .map(org.egov.calendar.domain.PartnerUse::of).toList();
            if (uses.isEmpty() || uses.size() > 10 || found.stream().anyMatch(java.util.Optional::isEmpty)) {
                errors.put(ErrorCodes.INVALID_USES, "uses must list at least one of "
                        + org.egov.calendar.domain.PartnerUse.codes());
            } else {
                // each once, in a fixed order, so the same answers always read the same
                useCodes = found.stream().map(java.util.Optional::get).distinct().sorted().map(Enum::name).toList();
            }
        }
        if (organisation != null && (!StringUtils.hasText(organisation) || organisation.trim().length() > 256)) {
            errors.put(ErrorCodes.INVALID_FIELD_LENGTH, "organisation is required (at most 256 characters)");
        }
        Optional<org.egov.calendar.domain.OrganisationType> type = org.egov.calendar.domain.OrganisationType.of(organisationType);
        if (organisationType != null && type.isEmpty()) {
            errors.put(ErrorCodes.INVALID_ORGANISATION_TYPE, "organisationType must be one of "
                    + org.egov.calendar.domain.OrganisationType.codes());
        }
        if (!errors.isEmpty()) {
            throw new CustomException(errors);
        }
        Map<String, Object> changes = new java.util.LinkedHashMap<>();
        if (organisation != null && !organisation.trim().equals(user.organisation())) {
            users.setOrganisation(user.id(), organisation.trim());
            changes.put("organisation", org.egov.calendar.service.audit.CampaignDiff.fromTo(user.organisation(), organisation.trim()));
        }
        if (type.isPresent() && !type.get().name().equals(user.organisationType())) {
            users.setOrganisationType(user.id(), type.get().name());
            changes.put("organisationType", org.egov.calendar.service.audit.CampaignDiff.fromTo(user.organisationType(), type.get().name()));
        }
        if (useCodes != null && !useCodes.equals(user.uses())) {
            users.setUses(user.id(), useCodes);
            changes.put("uses", org.egov.calendar.service.audit.CampaignDiff.fromTo(user.uses(), useCodes));
        }
        if (!changes.isEmpty()) {
            auditLog.record(org.egov.calendar.service.audit.AuditLog.PARTNER_USER, user.id().toString(),
                    org.egov.calendar.service.audit.AuditLog.UPDATED, changes,
                    org.egov.calendar.service.audit.Actor.partner(user.id(), null), null, null);
        }
        return users.findById(user.id()).orElseThrow();
    }

    private static String trim(String s, int max) {
        if (s == null) {
            return null;
        }
        String t = s.trim();
        return t.length() > max ? t.substring(0, max) : t;
    }
}
