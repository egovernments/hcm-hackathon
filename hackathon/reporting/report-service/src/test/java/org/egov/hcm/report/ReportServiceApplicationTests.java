package org.egov.hcm.report;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.io.InputStream;
import java.util.Map;
import java.util.stream.Stream;
import org.egov.hcm.report.model.ChatMessageResponse;
import org.egov.hcm.report.model.PreviewRequest;
import org.egov.hcm.report.model.PreviewResponse;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.yaml.snakeyaml.Yaml;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

@SpringBootTest
@AutoConfigureMockMvc
@Import(TestContainersConfig.class)
class ReportServiceApplicationTests {

    static final Map<String, Object> CONTRACT = load();

    @Autowired
    MockMvc mvc;

    @Autowired
    JsonMapper json;

    @Value("${report.internal.credential}")
    String credential;

    @Test
    void unimplementedOperationAnswers501() throws Exception {
        mvc.perform(post("/report-service/v1/chat/messages/_create")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(requestExample("/chat/messages/_create", null))))
                .andExpect(status().isNotImplemented());
    }

    @Test
    void internalOperationsAreServedOnlyUnderTheInternalBasePath() throws Exception {
        String body = json.writeValueAsString(requestExample("/internal/runs/_execute", null));
        mvc.perform(post("/report-service-internal/v1/internal/runs/_execute").header("Authorization", "Bearer " + credential)
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.Errors[0].params.id").isNotEmpty());
        mvc.perform(post("/report-service/v1/internal/runs/_execute").header("Authorization", "Bearer " + credential)
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isNotFound());
    }

    @Test
    void contextSearchWithTheScopeSourceDownAndNoCacheAnswers503() throws Exception {
        mvc.perform(post("/report-service/v1/meta/context/_search")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(ContextSearchTests.request(ContextSearchTests.NATIONAL,
                                "NATIONAL_SUPERVISOR", "north", "n0"))))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.Errors[0].code").value("SCOPE_SOURCE_UNAVAILABLE"))
                .andExpect(jsonPath("$.Errors[0].params.retryAfterSeconds").value("30"));
    }

    static Stream<Arguments> examples() {
        return Stream.of(
                Arguments.of(requestExample("/reports/_preview", "coverageByDistrict"), PreviewRequest.class),
                Arguments.of(responseExample("/reports/_preview", "coverageByDistrict"), PreviewResponse.class),
                Arguments.of(responseExample("/chat/messages/_create", "answerForm"), ChatMessageResponse.class));
    }

    @ParameterizedTest
    @MethodSource("examples")
    void contractExampleRoundTripsThroughGeneratedModel(Object example, Class<?> model) {
        JsonNode expected = json.valueToTree(example);
        Object parsed = json.treeToValue(expected, model);
        assertThat(json.readTree(json.writeValueAsString(parsed))).isEqualTo(json.readTree(json.writeValueAsString(expected)));
    }

    static Object requestExample(String path, String name) {
        Map<String, Object> examples = at(CONTRACT, "paths", path, "post", "requestBody", "content", "application/json", "examples");
        return at(examples, name == null ? examples.keySet().iterator().next() : name, "value");
    }

    static Object responseExample(String path, String name) {
        return at(CONTRACT, "paths", path, "post", "responses", "200", "content", "application/json", "examples", name, "value");
    }

    @SuppressWarnings("unchecked")
    static <T> T at(Object node, String... keys) {
        for (String key : keys) {
            node = ((Map<String, Object>) node).get(key);
        }
        return (T) node;
    }

    static Map<String, Object> load() {
        try (InputStream in = ReportServiceApplicationTests.class.getResourceAsStream("/contract/report-service.yaml")) {
            return new Yaml().load(in);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }
}
