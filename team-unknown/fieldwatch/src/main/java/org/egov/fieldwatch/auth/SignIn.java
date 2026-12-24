package org.egov.fieldwatch.auth;

import java.time.Instant;
import org.springframework.stereotype.Service;

/** Checks a password and opens or closes a session. Used by the old and the new sign-in calls. */
@Service
public class SignIn {
    public record Opened(String token, Instant expiresAt, Viewer viewer) {}

    /** lockedOut: too many wrong passwords. Otherwise the user id or the password is wrong, and we do not say which. */
    public static class Refused extends RuntimeException {
        public final boolean lockedOut;

        Refused(boolean lockedOut) {
            super(lockedOut ? "Too many wrong passwords. Try again later." : "The user id or password is wrong.");
            this.lockedOut = lockedOut;
        }
    }

    private final UserDirectory users;
    private final SessionStore sessions;
    private final Assignments assignments;

    SignIn(UserDirectory users, SessionStore sessions, Assignments assignments) {
        this.users = users;
        this.sessions = sessions;
        this.assignments = assignments;
    }

    public Opened open(String userId, String password) {
        if (sessions.isLockedOut(userId)) throw new Refused(true);
        if (!users.passwordMatches(userId, password)) {
            // Only known users are counted, so made-up user ids cannot fill memory. The tester's password is public, so a lock would only keep judges out.
            if (users.exists(userId) && !DemoSupervisors.TESTER.equals(userId)) sessions.recordFailure(userId);
            throw new Refused(false);
        }
        sessions.clearFailures(userId);
        SessionStore.Issued issued = sessions.open(userId);
        return new Opened(issued.token(), issued.expiresAt(), new Viewer(userId, assignments.of(userId)));
    }

    /** Without a password, for a user who is signed in already. Ends when that sign-in does, so nobody stays signed in by going on again and again. */
    public Opened goOn(String userId, Instant until) {
        SessionStore.Issued issued = sessions.open(userId, until);
        return new Opened(issued.token(), issued.expiresAt(), new Viewer(userId, assignments.of(userId)));
    }

    /** When this sign-in runs out. In the past when there is none. */
    public Instant endOf(String token) {
        return sessions.find(token).map(SessionStore.Session::expiresAt).orElse(Instant.EPOCH);
    }

    public void close(String token) {
        sessions.close(token);
    }
}
