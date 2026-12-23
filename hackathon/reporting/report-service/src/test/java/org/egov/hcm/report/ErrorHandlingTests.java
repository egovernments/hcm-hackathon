package org.egov.hcm.report;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.matchesPattern;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.json.JsonMapper;

@SpringBootTest
@AutoConfigureMockMvc
@Import({ErrorHandlingTests.FailingController.class, TestContainersConfig.class})
class ErrorHandlingTests {

    private static final String PREVIEW = "/report-service/v1/reports/_preview";

    @Autowired
    MockMvc mvc;

    @Autowired
    JsonMapper json;

    @RestController
    static class FailingController {

        @PostMapping("/test/fail/{code}")
        void fail(@PathVariable ErrorCode code) {
            throw new ReportException(code, "Test message.", "Test description.", Map.of());
        }

        @PostMapping("/test/boom")
        void boom() {
            throw new IllegalStateException("hidden-detail select 1");
        }
    }

    static List<Map<String, Object>> catalogue() {
        return ReportServiceApplicationTests.at(ReportServiceApplicationTests.CONTRACT, "x-error-catalogue");
    }

    @ParameterizedTest
    @MethodSource("catalogue")
    void everyCatalogueCodeAnswersItsStatus(Map<String, Object> entry) throws Exception {
        mvc.perform(post("/test/fail/" + entry.get("code")))
                .andExpect(status().is((Integer) entry.get("httpStatus")))
                .andExpect(jsonPath("$.ResponseInfo.status").value("failed"))
                .andExpect(jsonPath("$.ResponseInfo.correlationId").isNotEmpty())
                .andExpect(jsonPath("$.Errors[0].code").value(entry.get("code")))
                .andExpect(jsonPath("$.Errors[0].message").value("Test message."));
    }

    @Test
    void catalogueCoversEveryErrorCode() {
        assertThat(catalogue()).extracting(e -> e.get("code"))
                .containsExactlyInAnyOrder(Arrays.stream(ErrorCode.values()).map(ErrorCode::getValue).toArray());
    }

    @Test
    void unexpectedExceptionAnswersInternalErrorWithoutDetail() throws Exception {
        String body = mvc.perform(post("/test/boom"))
                .andExpect(status().isInternalServerError())
                .andExpect(jsonPath("$.Errors[0].code").value("INTERNAL_ERROR"))
                .andExpect(jsonPath("$.ResponseInfo.correlationId").value(matchesPattern("[0-9a-f-]{36}")))
                .andExpect(jsonPath("$.Errors[0].params.correlationId").value(matchesPattern("[0-9a-f-]{36}")))
                .andReturn().getResponse().getContentAsString();
        assertThat(body).doesNotContain("hidden-detail", "select", "IllegalStateException", "at org.", "trace");
    }

    @Test
    void malformedJsonAnswersInvalidRequest() throws Exception {
        mvc.perform(post(PREVIEW).contentType(MediaType.APPLICATION_JSON).content("{\"RequestInfo\": {"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.Errors[0].code").value("INVALID_REQUEST"))
                .andExpect(jsonPath("$.ResponseInfo.correlationId").isNotEmpty());
    }

    @Test
    @SuppressWarnings("unchecked")
    void contractConstraintFailureAnswersInvalidRequestWithCallerCorrelationId() throws Exception {
        Map<String, Object> request = new HashMap<>((Map<String, Object>) ReportServiceApplicationTests
                .requestExample("/reports/_preview", "coverageByDistrict"));
        Map<String, Object> requestInfo = new HashMap<>((Map<String, Object>) request.get("RequestInfo"));
        requestInfo.put("correlationId", "corr-test-01");
        request.put("RequestInfo", requestInfo);
        request.remove("spec");
        mvc.perform(post(PREVIEW).contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(request)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.Errors[0].code").value("INVALID_REQUEST"))
                .andExpect(jsonPath("$.Errors[0].params.field").value("spec"))
                .andExpect(jsonPath("$.ResponseInfo.correlationId").value("corr-test-01"))
                .andExpect(jsonPath("$.ResponseInfo.msgId").value("msg-preview-01"));
    }
}
