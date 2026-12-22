package org.egov.calendar.config;

import lombok.RequiredArgsConstructor;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

/**
 * Until login exists, administrator actions (settings changes, area list uploads) need the shared admin key
 * (calendar.admin-key) in the X-Admin-Key header. With no key configured, those actions are off.
 */
@Component
@RequiredArgsConstructor
public class AdminKeyGuard {

    public static final String HEADER = "X-Admin-Key";

    private final CalendarProperties properties;

    public void require(String given) {
        String expected = properties.getAdminKey();
        if (expected == null || expected.isBlank()) {
            throw new CustomException(ErrorCodes.SETTINGS_CHANGES_OFF,
                    "Administrator changes are switched off on this server (no admin key is configured)",
                    HttpStatus.FORBIDDEN);
        }
        boolean ok = given != null && MessageDigest.isEqual(given.getBytes(StandardCharsets.UTF_8),
                expected.getBytes(StandardCharsets.UTF_8));
        if (!ok) {
            throw new CustomException(ErrorCodes.ADMIN_KEY_REQUIRED,
                    "Send the admin key in the " + HEADER + " header for this change", HttpStatus.UNAUTHORIZED);
        }
    }
}
