package org.egov.hcm.report.core.run;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class RequestHashTests {

    static final JsonMapper JSON = JsonMapper.builder().build();

    static Map<String, Object> body(String first, Object firstValue, String second, Object secondValue) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put(first, firstValue);
        body.put(second, secondValue);
        return body;
    }

    @Test
    void keyOrderAndNullFieldsDoNotChangeTheHash() {
        String a = RequestHash.of(JSON, body("type", "DAILY", "parameters", body("timeOfDay", "08:00", "weekday", null)));
        String b = RequestHash.of(JSON, body("parameters", Map.of("timeOfDay", "08:00"), "type", "DAILY"));
        assertThat(a).isEqualTo(b).hasSize(64);
    }

    @Test
    void anyValueOrListOrderChangesTheHash() {
        String a = RequestHash.of(JSON, Map.of("channels", List.of("IN_APP", "EMAIL")));
        assertThat(RequestHash.of(JSON, Map.of("channels", List.of("EMAIL", "IN_APP")))).isNotEqualTo(a);
        assertThat(RequestHash.of(JSON, Map.of("channels", List.of("IN_APP")))).isNotEqualTo(a);
    }
}
