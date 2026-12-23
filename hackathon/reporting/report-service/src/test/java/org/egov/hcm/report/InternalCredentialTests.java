package org.egov.hcm.report;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.egov.hcm.report.api.InternalApi;
import org.egov.hcm.report.api.InternalController;
import org.egov.hcm.report.api.InternalCredential;
import org.egov.hcm.report.api.MetaApi;
import org.egov.hcm.report.core.run.ScheduleDispatcher;
import org.egov.hcm.report.error.ApiExceptionHandler;
import org.egov.hcm.report.model.ContextSearchRequest;
import org.egov.hcm.report.model.ExecuteRunRequest;
import org.egov.hcm.report.model.RequestInfo;
import org.egov.hcm.report.model.UserInfo;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.AutoConfigurations;
import org.springframework.boot.autoconfigure.context.PropertyPlaceholderAutoConfiguration;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.core.MethodParameter;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.web.method.HandlerMethod;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

@SpringBootTest
@AutoConfigureMockMvc
@Import(TestContainersConfig.class)
class InternalCredentialTests {

    static final String INTERNAL = "/report-service-internal/v1";
    static final String EXECUTE = "/internal/runs/_execute";
    static final String DISPATCH = "/internal/schedules/_dispatch";

    @Autowired
    MockMvc mvc;

    @Autowired
    JsonMapper json;

    @Autowired
    ApiExceptionHandler handler;

    @Value("${report.internal.credential}")
    String credential;

    ResultActions call(String path, String authorization, Object body) throws Exception {
        var request = post(path).contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body));
        if (authorization != null) {
            request.header("Authorization", authorization);
        }
        return mvc.perform(request);
    }

    ResultActions execute(String authorization) throws Exception {
        return call(INTERNAL + EXECUTE, authorization, ReportServiceApplicationTests.requestExample(EXECUTE, null));
    }

    static JsonNode withoutVolatile(JsonNode error) {
        ObjectNode responseInfo = (ObjectNode) error.get("ResponseInfo");
        responseInfo.remove("correlationId");
        responseInfo.remove("ts");
        return error;
    }

    @Test
    void rightCredentialReachesEveryInternalOperation() throws Exception {
        for (String path : List.of(EXECUTE, "/internal/insights/_refresh")) {
            call(INTERNAL + path, "Bearer " + credential, ReportServiceApplicationTests.requestExample(path, null))
                    .andExpect(status().isNotImplemented());
        }
        call(INTERNAL + DISPATCH, "Bearer " + credential, ReportServiceApplicationTests.requestExample(DISPATCH, null))
                .andExpect(status().isOk()).andExpect(jsonPath("$.dispatched").isArray());
        execute("bearer " + credential).andExpect(status().isNotImplemented());
    }

    @Test
    void missingOrWrongCredentialLooksLikeNoOperation() throws Exception {
        String unknown = call(INTERNAL + "/internal/nothing/_here", null, Map.of()).andExpect(status().isNotFound())
                .andReturn().getResponse().getContentAsString();
        String last = credential.substring(credential.length() - 1);
        List<String> wrong = Arrays.asList(null, "", "Bearer", "Bearer ", "Basic " + credential, credential,
                "Bearer " + credential.substring(0, credential.length() - 1) + ("x".equals(last) ? "y" : "x"),
                "Bearer " + credential + "x", "Bearer " + credential.substring(1), "Bearer  " + credential,
                "Bearer " + UUID.randomUUID());
        for (String authorization : wrong) {
            String body = execute(authorization).andExpect(status().isNotFound())
                    .andExpect(jsonPath("$.ResponseInfo.status").value("failed"))
                    .andExpect(jsonPath("$.ResponseInfo.correlationId").isNotEmpty())
                    .andExpect(jsonPath("$.Errors[0].code").value("NOT_FOUND"))
                    .andReturn().getResponse().getContentAsString();
            assertThat(withoutVolatile(json.readTree(body))).isEqualTo(withoutVolatile(json.readTree(unknown)));
            assertThat(body).doesNotContain(credential);
        }
    }

    @Test
    void wrongCredentialNeverDispatches() throws Exception {
        for (String authorization : Arrays.asList(null, "Bearer " + UUID.randomUUID(), credential)) {
            call(INTERNAL + DISPATCH, authorization, ReportServiceApplicationTests.requestExample(DISPATCH, null))
                    .andExpect(status().isNotFound()).andExpect(jsonPath("$.Errors[0].code").value("NOT_FOUND"));
        }
    }

    @Test
    void bodyIsNotReadBeforeTheCredentialIsChecked() throws Exception {
        call(INTERNAL + EXECUTE, null, Map.of("unexpected", true)).andExpect(status().isNotFound());
        call(INTERNAL + EXECUTE, "Bearer " + credential, Map.of("unexpected", true)).andExpect(status().isBadRequest());
    }

    @Test
    void wrongMethodNeverReachesAnInternalHandler() throws Exception {
        MvcResult result = mvc.perform(get(INTERNAL + EXECUTE)).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.Errors[0].code").value("INVALID_REQUEST")).andReturn();
        assertThat(result.getHandler()).isNull();
    }

    @Test
    void wrongContentTypeNeverReachesAnInternalHandler() throws Exception {
        MvcResult result = mvc.perform(post(INTERNAL + EXECUTE).contentType(MediaType.TEXT_PLAIN).content("x"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.Errors[0].code").value("INVALID_REQUEST")).andReturn();
        assertThat(result.getHandler()).isNull();
    }

    @Test
    void configuredCredentialIsTrimmed() throws Exception {
        InternalCredential guard = new InternalCredential("  " + credential + "\n");
        HandlerMethod internal = new HandlerMethod(new InternalController(mock(ScheduleDispatcher.class)),
                InternalApi.class.getMethod("executeRun", ExecuteRunRequest.class));
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.addHeader("Authorization", "Bearer " + credential);
        assertThat(guard.preHandle(request, new MockHttpServletResponse(), internal)).isTrue();
    }

    @Test
    void credentialGivesNothingOnThePublicPath() throws Exception {
        call("/report-service/v1" + EXECUTE, "Bearer " + credential, ReportServiceApplicationTests.requestExample(EXECUTE, null))
                .andExpect(status().isNotFound());
        ContextSearchTests.assertForbidden(call("/report-service/v1/meta/context/_search", "Bearer " + credential,
                ContextSearchTests.request(null, null, "tenant.a", "CTX-A")), "SCOPE_DENIED");
    }

    @Test
    void internalCallsDropUserInfo() throws Exception {
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(new MockHttpServletRequest()));
        try {
            UserInfo user = new UserInfo(UUID.randomUUID(), "tenant.a");
            ExecuteRunRequest internal = new ExecuteRunRequest().requestInfo(new RequestInfo("dag").userInfo(user));
            handler.afterBodyRead(internal, null, new MethodParameter(
                    InternalApi.class.getMethod("executeRun", ExecuteRunRequest.class), 0)
                    .withContainingClass(InternalController.class), ExecuteRunRequest.class, null);
            assertThat(internal.getRequestInfo().getUserInfo()).isNull();

            ContextSearchRequest pub = new ContextSearchRequest().requestInfo(new RequestInfo("ui").userInfo(user));
            handler.afterBodyRead(pub, null, new MethodParameter(
                    MetaApi.class.getMethod("searchContext", ContextSearchRequest.class), 0), ContextSearchRequest.class, null);
            assertThat(pub.getRequestInfo().getUserInfo()).isSameAs(user);
        } finally {
            RequestContextHolder.resetRequestAttributes();
        }
    }

    ApplicationContextRunner startup() {
        return new ApplicationContextRunner()
                .withConfiguration(AutoConfigurations.of(PropertyPlaceholderAutoConfiguration.class))
                .withUserConfiguration(InternalCredential.class);
    }

    @Test
    void startUpFailsWithoutTheCredential() {
        startup().run(context -> assertThat(context).hasFailed());
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "   ", "short-but-not-blank-credential"})
    void startUpFailsWithABlankOrShortCredential(String value) {
        startup().withPropertyValues("report.internal.credential=" + value).run(context -> {
            assertThat(context).hasFailed();
            for (Throwable t = context.getStartupFailure(); t != null; t = t.getCause()) {
                if (!value.isBlank()) {
                    assertThat(String.valueOf(t.getMessage())).doesNotContain(value);
                }
            }
        });
    }

    @Test
    void startUpSucceedsWithALongEnoughCredential() {
        startup().withPropertyValues("report.internal.credential=" + credential)
                .run(context -> assertThat(context).hasNotFailed().hasSingleBean(InternalCredential.class));
    }
}
