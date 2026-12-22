package org.egov.calendar.service.auth;

import com.nimbusds.jose.JOSEException;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.MACSigner;
import com.nimbusds.jose.crypto.MACVerifier;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import lombok.extern.slf4j.Slf4j;
import org.egov.calendar.config.CalendarProperties;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Date;
import java.util.UUID;

/**
 * The calendar's own sign-in token, given after a Google sign-in: a JWT signed with HMAC-SHA256, holding only the
 * user id. Tokens from anyone else (for example a DIGIT token from HCM Console) are not ours and are ignored.
 */
@Slf4j
@Component
public class SessionTokens {

    public static final String ISSUER = "campaign-calendar";

    private final byte[] secret;
    private final long lifetimeMs;

    /** What a token says, when it is ours. */
    public sealed interface Reading permits NotOurs, Bad, Good {
    }

    public record NotOurs() implements Reading {
    }

    public record Bad() implements Reading {
    }

    public record Good(UUID userId) implements Reading {
    }

    public SessionTokens(CalendarProperties properties) {
        String configured = properties.getAuth().getTokenSecret();
        if (StringUtils.hasText(configured)) {
            secret = sha256(configured);
        } else {
            secret = new byte[32];
            new SecureRandom().nextBytes(secret);
            log.warn("calendar.auth.token-secret is not set: partners must sign in again after a restart");
        }
        lifetimeMs = properties.getAuth().getTokenHours() * 3_600_000L;
    }

    /** A new token for a user, and when it stops working. */
    public record Issued(String token, long expiresAt) {
    }

    public Issued issue(UUID userId) {
        long now = System.currentTimeMillis();
        long exp = now + lifetimeMs;
        try {
            SignedJWT jwt = new SignedJWT(new JWSHeader(JWSAlgorithm.HS256), new JWTClaimsSet.Builder()
                    .issuer(ISSUER).subject(userId.toString()).issueTime(new Date(now)).expirationTime(new Date(exp))
                    .jwtID(UUID.randomUUID().toString()).build());
            jwt.sign(new MACSigner(secret));
            return new Issued(jwt.serialize(), exp);
        } catch (JOSEException e) {
            throw new IllegalStateException("The sign-in token could not be signed", e);
        }
    }

    public Reading read(String token) {
        com.nimbusds.jwt.JWT parsed;
        String issuer;
        try {
            parsed = com.nimbusds.jwt.JWTParser.parse(token);
            issuer = parsed.getJWTClaimsSet().getIssuer();
        } catch (Exception e) {
            return new NotOurs();
        }
        if (!ISSUER.equals(issuer)) {
            return new NotOurs();
        }
        if (!(parsed instanceof SignedJWT jwt)) {
            // claims to be ours but is not signed
            return new Bad();
        }
        try {
            if (!JWSAlgorithm.HS256.equals(jwt.getHeader().getAlgorithm()) || !jwt.verify(new MACVerifier(secret))) {
                return new Bad();
            }
            Date exp = jwt.getJWTClaimsSet().getExpirationTime();
            if (exp == null || exp.getTime() < System.currentTimeMillis()) {
                return new Bad();
            }
            return new Good(UUID.fromString(jwt.getJWTClaimsSet().getSubject()));
        } catch (Exception e) {
            return new Bad();
        }
    }

    private static byte[] sha256(String s) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.UTF_8));
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
