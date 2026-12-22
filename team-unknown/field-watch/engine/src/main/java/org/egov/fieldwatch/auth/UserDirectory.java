package org.egov.fieldwatch.auth;

import java.util.HashMap;
import java.util.Map;
import java.util.regex.Pattern;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Component;

/**
 * The users who may sign in. Holds bcrypt hashes only.
 * Users listed in FIELDWATCH_AUTH_USERS come first. With FIELDWATCH_DEMO=true, every other user in the assignment table
 * signs in with the one demo password hash.
 */
@Component
class UserDirectory {
    private static final Pattern USER_ID = Pattern.compile("[A-Za-z0-9._-]{1,64}");
    private static final Pattern BCRYPT = Pattern.compile("\\$2[aby]?\\$\\d\\d\\$[./A-Za-z0-9]{53}");

    private final BCryptPasswordEncoder encoder = new BCryptPasswordEncoder();
    private final Map<String, String> hashes = new HashMap<>();
    // Checked when the user id is unknown, so a wrong user id takes as long as a wrong password.
    private final String decoy = encoder.encode("not-a-real-password");

    private final String demoHash;
    private final Assignments assignments;

    UserDirectory(AuthProperties properties, DemoProperties demo, Assignments assignments) {
        this.assignments = assignments;
        if (demo.enabled() && !BCRYPT.matcher(demo.passwordHash()).matches()) {
            throw new IllegalStateException("FIELDWATCH_DEMO is on, so set FIELDWATCH_DEMO_PASSWORD_HASH to a bcrypt hash.");
        }
        this.demoHash = demo.enabled() ? demo.passwordHash() : null;
        for (String entry : properties.users()) {
            String trimmed = entry.trim();
            if (trimmed.isEmpty()) continue;
            int colon = trimmed.indexOf(':');
            String userId = colon < 0 ? trimmed : trimmed.substring(0, colon);
            String hash = colon < 0 ? "" : trimmed.substring(colon + 1);
            if (!USER_ID.matcher(userId).matches() || !BCRYPT.matcher(hash).matches()) {
                // Never print the entry: it holds a password hash.
                throw new IllegalStateException("FIELDWATCH_AUTH_USERS: each entry must be user_id:bcrypt_hash. Check entry for user '"
                        + (USER_ID.matcher(userId).matches() ? userId : "?") + "'.");
            }
            if (hashes.put(userId, hash) != null) {
                throw new IllegalStateException("FIELDWATCH_AUTH_USERS: user '" + userId + "' is listed twice.");
            }
        }
    }

    boolean exists(String userId) {
        return hashOf(userId) != null;
    }

    boolean passwordMatches(String userId, String password) {
        String hash = hashOf(userId);
        boolean ok = encoder.matches(password, hash == null ? decoy : hash);
        return hash != null && ok;
    }

    private String hashOf(String userId) {
        String hash = hashes.get(userId);
        if (hash != null || demoHash == null || !USER_ID.matcher(userId).matches()) return hash;
        return assignments.of(userId).isEmpty() ? null : demoHash;
    }
}
