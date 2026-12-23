package org.egov.fieldwatch.web.models;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.fasterxml.jackson.databind.annotation.JsonNaming;
import java.time.LocalDate;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import org.egov.common.contract.request.RequestInfo;
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class MetricsSearchRequest implements RequestInfoHolder {
    @JsonProperty("RequestInfo")
    private RequestInfo requestInfo;

    @JsonProperty("Metrics")
    private Period metrics;

    /** Campaign days, both included. Without them, every day counts. */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    public static class Period {
        private LocalDate fromDay;
        private LocalDate toDay;
    }
}
