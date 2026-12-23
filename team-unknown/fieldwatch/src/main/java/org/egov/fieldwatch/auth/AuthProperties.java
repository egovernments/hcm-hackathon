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
 * @param roles        HCM role code for levels 1 to 4, in that order: health facility or ward, district, state, country
 */
@ConfigurationProperties("fieldwatch.auth")
public record AuthProperties(
        @DefaultValue List<String> users,
        @DefaultValue("12h") Duration sessionTtl,
        @DefaultValue("5") int maxFailures,
        @DefaultValue("30m") Duration lockout,
        @DefaultValue({"FIELD_SUPERVISOR", "DISTRICT_SUPERVISOR", "CAMPAIGN_MANAGER", "CAMPAIGN_MANAGER"}) List<String> roles) {

    /** The HCM role code for a level, or "LEVEL_n" when no name is set for it. */
    public String roleOf(int level) {
        return level >= 1 && level <= roles.size() ? roles.get(level - 1).trim() : "LEVEL_" + level;
    }
}
