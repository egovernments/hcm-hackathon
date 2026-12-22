package org.egov.calendar.service.notify;

import lombok.extern.slf4j.Slf4j;
import org.egov.calendar.config.CalendarProperties;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.HexFormat;
import java.util.Locale;

/**
 * Tokens for links in emails. Unsubscribe and "stop owner emails" links are signed (HMAC-SHA256 over the
 * purpose and an id), so nothing secret is stored; a confirmation token is random and only its hash is stored.
 */
@Slf4j
@Component
public class EmailTokens {

    private static final SecureRandom RANDOM = new SecureRandom();
    private final byte[] secret;

    public EmailTokens(CalendarProperties properties) {
        String configured = properties.getMail().getTokenSecret();
        if (StringUtils.hasText(configured)) {
            secret = configured.getBytes(StandardCharsets.UTF_8);
        } else {
            secret = new byte[32];
            RANDOM.nextBytes(secret);
            log.warn("calendar.mail.token-secret is not set: unsubscribe links in emails stop working after a restart");
        }
    }

    /** A signed token for one purpose and id, for example ("unsubscribe", subscription id). */
    public String sign(String purpose, String id) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secret, "HmacSHA256"));
            byte[] out = mac.doFinal((purpose + ":" + id).getBytes(StandardCharsets.UTF_8));
            return Base64.getUrlEncoder().withoutPadding().encodeToString(out);
        } catch (java.security.GeneralSecurityException e) {
            throw new IllegalStateException("HMAC-SHA256 is not available", e);
        }
    }

    /** Whether a token was signed for this purpose and id (compared in constant time). */
    public boolean verify(String purpose, String id, String token) {
        if (token == null || id == null) {
            return false;
        }
        return MessageDigest.isEqual(sign(purpose, id).getBytes(StandardCharsets.US_ASCII),
                token.getBytes(StandardCharsets.US_ASCII));
    }

    /** A random token for a confirmation link. */
    public static String random() {
        byte[] b = new byte[32];
        RANDOM.nextBytes(b);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(b);
    }

    public static String sha256(String text) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 is not available", e);
        }
    }

    /** How an address is keyed in the notice log: never the address itself. */
    public static String recipientHash(String email) {
        return sha256(normalise(email));
    }

    public static String normalise(String email) {
        return email == null ? null : email.trim().toLowerCase(Locale.ROOT);
    }

    /** a***@example.org, for admin screens. */
    public static String mask(String email) {
        if (email == null) {
            return null;
        }
        int at = email.indexOf('@');
        return at <= 0 ? "***" : email.charAt(0) + "***" + email.substring(at);
    }

    /** A plain check: one @, something before it, a dot after it, no spaces; at most 320 characters. */
    public static boolean looksLikeEmail(String email) {
        return email != null && email.length() <= 320
                && email.trim().matches("[^@\\s]{1,64}@[^@\\s]+\\.[^@\\s]{2,}");
    }
}
