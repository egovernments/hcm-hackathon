package org.egov.fieldwatch.auth;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.Optional;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.web.util.UrlPathHelper;

/**
 * Every /api call except sign-in needs "Authorization: Bearer token" from POST /api/login.
 * The user's areas are read from the assignment table on each call, so a changed assignment applies at once.
 */
@Component
public class SignInFilter extends OncePerRequestFilter {
    static final String LOGIN = "/api/login";
    private static final String BEARER = "Bearer ";

    private final SessionStore sessions;
    private final Assignments assignments;

    SignInFilter(SessionStore sessions, Assignments assignments) {
        this.sessions = sessions;
        this.assignments = assignments;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        // The decoded path, as Spring routes it, so an encoded path such as /%61pi/flags is still checked.
        String path = UrlPathHelper.defaultInstance.getPathWithinApplication(request);
        return !path.contains("/api/") || path.equals(LOGIN); // contains: a made-up proxy prefix can stand in front
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        Optional<SessionStore.Session> session = token(request).flatMap(sessions::find);
        if (session.isEmpty()) {
            response.setStatus(HttpServletResponse.SC_UNAUTHORIZED);
            response.setContentType("application/json");
            response.getWriter().write("{\"code\":\"SIGN_IN\",\"message\":\"Sign in first.\",\"fields\":[]}");
            return;
        }
        String userId = session.get().userId();
        request.setAttribute(Viewer.ATTRIBUTE, new Viewer(userId, assignments.of(userId)));
        chain.doFilter(request, response);
    }

    public static Optional<String> token(HttpServletRequest request) {
        String header = request.getHeader("Authorization");
        if (header == null || !header.startsWith(BEARER)) return Optional.empty();
        String token = header.substring(BEARER.length()).trim();
        return token.isEmpty() ? Optional.empty() : Optional.of(token);
    }
}
