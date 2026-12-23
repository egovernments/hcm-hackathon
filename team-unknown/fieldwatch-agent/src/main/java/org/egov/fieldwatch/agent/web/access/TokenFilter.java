package org.egov.fieldwatch.agent.web.access;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Map;
import org.egov.fieldwatch.agent.config.AgentProperties;
import org.egov.fieldwatch.agent.web.models.Contract;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/** Lets only engines in. The token says which tenant a call belongs to, and each tenant has its own number of calls a minute. */
@Component
public class TokenFilter extends OncePerRequestFilter {
    public static final String TENANT = "agent.tenant";
    private static final int MIN_TOKEN = 32;
    private static final long MINUTE = 60_000;

    private record Window(long minute, int calls) {}

    private final Map<String, byte[]> tokens = new LinkedHashMap<>();
    private final Map<String, Window> calls = new HashMap<>();
    private final AgentProperties properties;
    private final ObjectMapper json;

    public TokenFilter(AgentProperties properties, ObjectMapper json) {
        this.properties = properties;
        this.json = json;
        for (String entry : properties.tokens().split(",")) {
            int colon = entry.indexOf(':');
            String token = entry.substring(colon + 1).strip();
            if (colon < 1 || token.length() < MIN_TOKEN) {
                throw new IllegalStateException("AGENT_TOKENS needs tenant:token for each tenant, with at least " + MIN_TOKEN + " characters in each token");
            }
            byte[] bytes = token.getBytes(StandardCharsets.UTF_8);
            // A token that two tenants share could not say whose call it is.
            boolean known = tokens.values().stream().anyMatch(t -> MessageDigest.isEqual(t, bytes));
            if (known || tokens.put(entry.substring(0, colon).strip(), bytes) != null) throw new IllegalStateException("AGENT_TOKENS repeats a tenant or a token");
        }
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        return request.getRequestURI().equals("/health");
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain) throws IOException, ServletException {
        String tenant = tenantOf(request.getHeader("Authorization"));
        if (tenant == null) {
            refuse(response, 401, "UNAUTHORIZED", "Unknown token");
        } else if (request.getContentLengthLong() < 0 || request.getContentLengthLong() > properties.maxRequestSize().toBytes()) {
            refuse(response, 413, "TOO_LARGE", "The request is too large, or does not say its size");
        } else if (!mayCall(tenant)) {
            response.setHeader("Retry-After", "30");
            refuse(response, 429, "BUSY", "Too many calls in one minute");
        } else {
            request.setAttribute(TENANT, tenant);
            chain.doFilter(request, response);
        }
    }

    private String tenantOf(String header) {
        if (header == null || !header.startsWith("Bearer ")) return null;
        byte[] given = header.substring(7).strip().getBytes(StandardCharsets.UTF_8);
        String found = null;
        for (Map.Entry<String, byte[]> token : tokens.entrySet()) {
            if (MessageDigest.isEqual(token.getValue(), given)) found = token.getKey();
        }
        return found;
    }

    private synchronized boolean mayCall(String tenant) {
        long minute = System.currentTimeMillis() / MINUTE;
        Window now = calls.merge(tenant, new Window(minute, 1), (old, one) -> old.minute() == minute ? new Window(minute, old.calls() + 1) : one);
        return now.calls() <= properties.callsPerMinute();
    }

    private void refuse(HttpServletResponse response, int status, String code, String message) throws IOException {
        response.setStatus(status);
        response.setContentType("application/json");
        json.writeValue(response.getOutputStream(), Contract.ErrorBody.of(code, message));
    }
}
