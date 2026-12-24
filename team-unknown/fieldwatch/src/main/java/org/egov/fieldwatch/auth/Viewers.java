package org.egov.fieldwatch.auth;

import jakarta.servlet.http.HttpServletRequest;
import java.util.Optional;
import java.util.function.Supplier;
import org.springframework.stereotype.Component;

/** For a connection that stays open: is the sign-in still valid, and which areas does the user have now? */
@Component
public class Viewers {
    private final SessionStore sessions;
    private final Assignments assignments;

    Viewers(SessionStore sessions, Assignments assignments) {
        this.sessions = sessions;
        this.assignments = assignments;
    }

    /** Can be asked again and again. Empty once the user has signed out or the sign-in has run out. */
    public Supplier<Optional<Viewer>> of(HttpServletRequest request) {
        String token = SignInFilter.token(request).orElse("");
        return () -> find(token);
    }

    public boolean isSignedIn(String token) {
        return sessions.find(token).isPresent();
    }

    /** The user this token belongs to, with the areas they have now. */
    public Optional<Viewer> find(String token) {
        return sessions.find(token).map(s -> new Viewer(s.userId(), assignments.of(s.userId())));
    }
}
