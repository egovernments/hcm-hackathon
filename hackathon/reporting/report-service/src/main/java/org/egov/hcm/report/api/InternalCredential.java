package org.egov.hcm.report.api;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Map;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.stereotype.Component;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

@Component
public class InternalCredential implements HandlerInterceptor, WebMvcConfigurer {

    static final int MIN_LENGTH = 32;
    private static final String BEARER = "Bearer ";

    private final byte[] expected;

    public InternalCredential(@Value("${report.internal.credential}") String credential) {
        String trimmed = credential == null ? "" : credential.strip();
        if (trimmed.length() < MIN_LENGTH) {
            throw new IllegalStateException("report.internal.credential must be set and at least " + MIN_LENGTH
                    + " characters long.");
        }
        this.expected = trimmed.getBytes(StandardCharsets.UTF_8);
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(this);
    }

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
        if (handler instanceof HandlerMethod method && InternalApi.class.isAssignableFrom(method.getBeanType())) {
            String header = request.getHeader(HttpHeaders.AUTHORIZATION);
            byte[] given = header != null && header.regionMatches(true, 0, BEARER, 0, BEARER.length())
                    ? header.substring(BEARER.length()).getBytes(StandardCharsets.UTF_8)
                    : new byte[0];
            if (!MessageDigest.isEqual(expected, given)) {
                throw new ReportException(ErrorCode.NOT_FOUND, "Not found.", "No operation at this path.", Map.of());
            }
        }
        return true;
    }
}
