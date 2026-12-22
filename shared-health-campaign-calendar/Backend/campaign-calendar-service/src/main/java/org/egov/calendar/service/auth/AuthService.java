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
        if (!StringUtils.hasText(organisation) || organisation.trim().length() > 256) {
            throw new CustomException(ErrorCodes.INVALID_FIELD_LENGTH, "organisation is required (at most 256 characters)");
        }
        users.setOrganisation(user.id(), organisation.trim());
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
