package org.egov.fieldwatch.web.access;

import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.io.InputStream;
import java.lang.reflect.Method;
import java.lang.reflect.Type;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import lombok.extern.slf4j.Slf4j;
import org.egov.common.contract.request.RequestInfo;
import org.egov.fieldwatch.api.ApiException;
import org.egov.fieldwatch.auth.AuthProperties;
import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.auth.Viewers;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.web.models.RequestInfoHolder;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.SmartInitializingSingleton;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.MethodParameter;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpInputMessage;
import org.springframework.http.converter.HttpMessageConverter;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.servlet.mvc.method.annotation.RequestBodyAdviceAdapter;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;
import org.yaml.snakeyaml.Yaml;

/**
 * Three of the four checks on every new call: a valid token, the user's own state, and a role that may use the call. The fourth, the
 * flag's area and level, is in FlagService. Runs once the body is read, because the token is in it, and before anything else looks at it.
 */
@Slf4j
@RestControllerAdvice(basePackages = RequestAccess.CONTROLLERS)
public class RequestAccess extends RequestBodyAdviceAdapter implements SmartInitializingSingleton {
    static final String CONTROLLERS = "org.egov.fieldwatch.web.controllers";
    public static final String SIGN_IN = "/fieldwatch/user/oauth/token";

    private final Map<String, List<String>> rolesByCall;
    private final Map<Method, Set<String>> rolesByMethod = new HashMap<>();
    private final ObjectProvider<RequestMappingHandlerMapping> calls;
    private final Viewers viewers;
    private final AuthProperties auth;
    private final HttpServletRequest request;
    private final String tenant;

    RequestAccess(@Value("classpath:role-actions.yaml") Resource file, @Qualifier("requestMappingHandlerMapping") ObjectProvider<RequestMappingHandlerMapping> calls,
                  Viewers viewers, AuthProperties auth, FieldWatchProperties properties, HttpServletRequest request) throws IOException {
        try (InputStream in = file.getInputStream()) {
            this.rolesByCall = new Yaml().load(in);
        }
        this.calls = calls;
        this.viewers = viewers;
        this.auth = auth;
        this.request = request;
        this.tenant = properties.tenant();
    }

    /** The engine does not start when a call has no roles, takes no RequestInfo, or when a listed call or role does not exist. */
    @Override
    public void afterSingletonsInstantiated() {
        Set<String> unused = new TreeSet<>(rolesByCall.keySet());
        calls.getObject().getHandlerMethods().forEach((mapping, handler) -> {
            if (!handler.getBeanType().getPackageName().equals(CONTROLLERS)) return;
            for (String path : mapping.getPatternValues()) {
                if (path.equals(SIGN_IN)) continue;
                if (!unused.remove(path) || !takesRequestInfo(handler)) {
                    throw new IllegalStateException(path + " needs its roles in role-actions.yaml and a body with RequestInfo.");
                }
                rolesByMethod.put(handler.getMethod(), Set.copyOf(rolesByCall.get(path)));
            }
        });
        if (!unused.isEmpty()) throw new IllegalStateException("role-actions.yaml lists calls that do not exist: " + unused);
        List<String> known = auth.roles().stream().map(String::trim).toList();
        rolesByCall.forEach((path, roles) -> {
            if (!known.containsAll(roles)) throw new IllegalStateException(path + " in role-actions.yaml has a role that is not in FIELDWATCH_ROLES.");
        });
    }

    private static boolean takesRequestInfo(HandlerMethod handler) {
        return Arrays.stream(handler.getMethodParameters())
                .anyMatch(p -> p.hasParameterAnnotation(RequestBody.class) && RequestInfoHolder.class.isAssignableFrom(p.getParameterType()));
    }

    @Override
    public boolean supports(MethodParameter parameter, Type type, Class<? extends HttpMessageConverter<?>> converter) {
        return true;
    }

    @Override
    public Object afterBodyRead(Object body, HttpInputMessage input, MethodParameter parameter, Type type,
                                Class<? extends HttpMessageConverter<?>> converter) {
        check(((RequestInfoHolder) body).getRequestInfo(), parameter.getMethod());
        return body;
    }

    @Override
    public Object handleEmptyBody(Object body, HttpInputMessage input, MethodParameter parameter, Type type,
                                  Class<? extends HttpMessageConverter<?>> converter) {
        throw signInFirst();
    }

    private void check(RequestInfo info, Method call) {
        if (info == null || info.getAuthToken() == null) throw signInFirst();
        Viewer viewer = viewers.find(info.getAuthToken()).orElseThrow(RequestAccess::signInFirst);
        // Whatever the browser wrote about the user is replaced: only the token counts.
        info.setUserInfo(HcmUsers.of(viewer, tenant, auth));

        String asked = request.getParameter("tenantId");
        if (!tenant.equals(asked == null ? "" : asked)) {
            throw new ApiException(400, "TENANT_ID_INVALID", "tenantId in the address must be the state you signed in for.", "tenantId");
        }
        Set<String> allowed = rolesByMethod.get(call);
        if (allowed == null || info.getUserInfo().getRoles().stream().noneMatch(role -> allowed.contains(role.getCode()))) {
            log.warn("Refused {} for user {}: no role for it", request.getRequestURI().replaceAll("[\r\n]", ""), viewer.userId());
            throw new ApiException(403, "NOT_AUTHORIZED", "Your role may not use this call.");
        }
        request.setAttribute(Viewer.ATTRIBUTE, viewer);
    }

    private static ApiException signInFirst() {
        return new ApiException(401, "InvalidAccessTokenException", "Sign in first.");
    }
}
