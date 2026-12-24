package org.egov.fieldwatch.campaigns;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletRequestWrapper;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import lombok.RequiredArgsConstructor;
import org.egov.fieldwatch.auth.Assignments;
import org.egov.fieldwatch.auth.SignInFilter;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.web.access.RequestAccess;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.web.util.UrlPathHelper;

/**
 * Hands each call to the campaign its user signed in to. The token decides, so the calls look the same with one campaign and with many.
 * At sign-in it is the first campaign that has the user. "name@state" or "name@campaign" names one, and so does HCM's own field tenantId.
 */
@Component
@Order(Ordered.LOWEST_PRECEDENCE - 1) // before the sign-in check, which runs last
@RequiredArgsConstructor
class CampaignRouter extends OncePerRequestFilter {
    private static final String CHOSEN = CampaignRouter.class.getName();
    private static final String USER = "username";

    private final MoreCampaigns more;
    private final FieldWatchProperties own;
    private final Assignments assignments;
    private final ObjectMapper mapper;

    /** The call after signing in, and the campaign it goes to. No campaign: the service's own. */
    private record Route(HttpServletRequest request, CampaignEngine campaign) {}

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        return more.running().isEmpty();
    }

    /** A live stream comes by once more when it ends. */
    @Override
    protected boolean shouldNotFilterAsyncDispatch() {
        return false;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain) throws ServletException, IOException {
        Route route = isAsyncDispatch(request) ? new Route(request, (CampaignEngine) request.getAttribute(CHOSEN)) : route(request);
        if (route.campaign() == null) {
            chain.doFilter(route.request(), response);
            return;
        }
        request.setAttribute(CHOSEN, route.campaign());
        route.campaign().handle(route.request(), response);
    }

    private Route route(HttpServletRequest request) throws IOException {
        if (UrlPathHelper.defaultInstance.getPathWithinApplication(request).equals(RequestAccess.SIGN_IN)) return signIn(request);
        Optional<String> header = SignInFilter.token(request);
        boolean inBody = header.isEmpty() && Objects.toString(request.getContentType(), "").startsWith(MediaType.APPLICATION_JSON_VALUE);
        HttpServletRequest asked = inBody ? new KeptBody(request) : request;
        String token = inBody ? tokenIn(asked) : header.orElse(null);
        return new Route(asked, more.running().stream().filter(c -> token != null && c.hasSignIn(token)).findFirst().orElse(null));
    }

    private Route signIn(HttpServletRequest request) {
        String given = Objects.toString(request.getParameter(USER), "");
        int at = given.lastIndexOf('@');
        String user = at < 0 ? given : given.substring(0, at), place = at < 0 ? request.getParameter("tenantId") : given.substring(at + 1);
        boolean here = place == null || place.equalsIgnoreCase(own.tenant()) || place.equalsIgnoreCase(own.campaign());
        List<CampaignEngine> there = more.running().stream().filter(c -> place == null || c.isAt(place)).toList();
        if (!here && there.isEmpty()) return new Route(request, null); // refused there, like any unknown user
        HttpServletRequest asked = at < 0 ? request : new HttpServletRequestWrapper(request) {
            @Override
            public String[] getParameterValues(String name) {
                return USER.equals(name) ? new String[]{user} : super.getParameterValues(name);
            }
        };
        if (here && !assignments.of(user).isEmpty()) return new Route(asked, null);
        return new Route(asked, there.stream().filter(c -> c.hasUser(user)).findFirst().orElse(here ? null : there.get(0)));
    }

    private String tokenIn(HttpServletRequest request) {
        try {
            return mapper.readTree(request.getInputStream()).path("RequestInfo").path("authToken").asText(null);
        } catch (IOException e) {
            return null; // not JSON: the service itself says so
        }
    }
}
