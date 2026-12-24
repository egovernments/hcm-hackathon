package org.egov.fieldwatch.auth;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Instant;
import java.util.Base64;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.stereotype.Component;

/**
 * Sign-in sessions and failed attempts, kept in memory. Restarting the engine signs everyone out.
 * Sessions are keyed by a hash of the token, so the tokens themselves are never stored.
 * Expiry uses real time, not the campaign clock: a replayed day must not stretch or shorten a sign-in.
 */
@Component
class SessionStore {
    record Session(String userId, Instant expiresAt) {}

    record Issued(String token, Instant expiresAt) {}

    private record Failures(int count, Instant lockedUntil) {}

    private final SecureRandom random = new SecureRandom();
    private final Map<String, Session> sessions = new ConcurrentHashMap<>();
    private final Map<String, Failures> failures = new ConcurrentHashMap<>();
    private final AuthProperties properties;
    private final Clock clock;

    SessionStore(AuthProperties properties, @Qualifier(AuthConfig.AUTH_CLOCK) Clock clock) {
        this.properties = properties;
        this.clock = clock;
    }

    Issued open(String userId) {
        return open(userId, clock.instant().plus(properties.sessionTtl()));
    }

    Issued open(String userId, Instant expiresAt) {
        Instant now = clock.instant();
        sessions.values().removeIf(s -> !s.expiresAt().isAfter(now));
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        sessions.put(hash(token), new Session(userId, expiresAt));
        return new Issued(token, expiresAt);
    }

    Optional<Session> find(String token) {
        String key = hash(token);
        Session session = sessions.get(key);
        if (session == null) return Optional.empty();
        if (!session.expiresAt().isAfter(clock.instant())) {
            sessions.remove(key, session);
            return Optional.empty();
        }
        return Optional.of(session);
    }

    void close(String token) {
        sessions.remove(hash(token));
    }

    boolean isLockedOut(String userId) {
        Failures f = failures.get(userId);
        return f != null && f.lockedUntil() != null && f.lockedUntil().isAfter(clock.instant());
    }

    void recordFailure(String userId) {
        Instant now = clock.instant();
        failures.compute(userId, (id, f) -> {
            int count = (f == null || (f.lockedUntil() != null && !f.lockedUntil().isAfter(now))) ? 1 : f.count() + 1;
            return new Failures(count, count >= properties.maxFailures() ? now.plus(properties.lockout()) : null);
        });
    }

    void clearFailures(String userId) {
        failures.remove(userId);
    }

    private static String hash(String token) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.UTF_8));
            return Base64.getEncoder().encodeToString(digest);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
