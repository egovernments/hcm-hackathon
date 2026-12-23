package org.egov.fieldwatch.web.models;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.fasterxml.jackson.databind.annotation.JsonNaming;
import java.util.List;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import org.egov.common.contract.response.ResponseInfo;
import org.egov.fieldwatch.checks.Condition;
import org.egov.fieldwatch.checks.Subject;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class SignalResponse {
    @JsonProperty("ResponseInfo")
    private ResponseInfo responseInfo;

    @JsonProperty("Signals")
    private List<Signal> signals;

    /** What a rule can measure. The edit form is built from it, so a new measurement needs no change in the dashboard. */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    public static class Signal {
        private String code;
        private String description;
        private Subject subject;
        private List<Param> params;
        private List<Metric> metrics;
    }

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public static class Param {
        private String name;
        private String description;
        private Type type;
        private Integer min;
        private Integer max;
        @JsonProperty("default")
        private Object defaultValue;
    }

    public enum Type { INTEGER, BOOLEAN }

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    public static class Metric {
        private String name;
        private String unit;
        private List<Condition.Op> ops;
        private int min;
        private int max;
    }
}
