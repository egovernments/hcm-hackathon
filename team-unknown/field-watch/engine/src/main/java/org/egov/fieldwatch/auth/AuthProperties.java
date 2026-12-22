package org.egov.fieldwatch.auth;

import java.time.Duration;
import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * Sign-in settings.
 *
 * @param users        one entry per user, "user_id:bcrypt_hash". Only hashes are stored, never passwords.
 * @param sessionTtl   how long a sign-in lasts
 * @param maxFailures  wrong passwords in a row before the user is locked out
 * @param lockout      how long a lockout lasts
 */
@ConfigurationProperties("fieldwatch.auth")
public record AuthProperties(
        @DefaultValue List<String> users,
        @DefaultValue("12h") Duration sessionTtl,
        @DefaultValue("5") int maxFailures,
        @DefaultValue("30m") Duration lockout) {}
