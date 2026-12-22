package org.egov.calendar.service.audit;

import org.egov.calendar.web.models.RequestInfo;
import org.springframework.util.StringUtils;

import java.util.UUID;

/**
 * Who made a change, as far as the audit log keeps it: the kind of caller, the signed-in partner's id (never their
 * email or name) and the request's RequestInfo.msgId.
 */
public record Actor(Kind kind, UUID userId, String requestMsgId) {

    public enum Kind {
        /** HCM Console (no sign-in). */
        HCM,
        /** An external partner: signed in (userId set) or adding a campaign without signing in. */
        PARTNER,
        /** Someone with the shared admin key (settings, area list). */
        ADMIN,
        /** The service itself, for example the nightly re-check. */
        SYSTEM,
        /** Someone using a signed link from an email (confirm a sign-up, unsubscribe, stop owner emails). */
        EMAIL_LINK
    }

    private static final int MAX_MSG_ID = 256;

    public static Actor hcm(RequestInfo requestInfo) {
        return new Actor(Kind.HCM, null, msgId(requestInfo));
    }

    public static Actor partner(UUID userId, RequestInfo requestInfo) {
        return new Actor(Kind.PARTNER, userId, msgId(requestInfo));
    }

    public static Actor admin(RequestInfo requestInfo) {
        return new Actor(Kind.ADMIN, null, msgId(requestInfo));
    }

    public static Actor system() {
        return new Actor(Kind.SYSTEM, null, null);
    }

    public static Actor emailLink() {
        return new Actor(Kind.EMAIL_LINK, null, null);
    }

    private static String msgId(RequestInfo requestInfo) {
        if (requestInfo == null || !StringUtils.hasText(requestInfo.getMsgId())) {
            return null;
        }
        String id = requestInfo.getMsgId().trim();
        return id.length() > MAX_MSG_ID ? id.substring(0, MAX_MSG_ID) : id;
    }
}
