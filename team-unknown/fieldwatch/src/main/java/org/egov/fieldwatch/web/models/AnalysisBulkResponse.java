package org.egov.fieldwatch.web.models;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.fasterxml.jackson.databind.annotation.JsonNaming;
import io.swagger.v3.oas.annotations.media.Schema;
import java.util.List;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import org.egov.common.contract.response.ResponseInfo;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class AnalysisBulkResponse {
    @JsonProperty("ResponseInfo")
    private ResponseInfo responseInfo;

    @JsonProperty("Current")
    private Current current;

    @JsonProperty("TotalCount")
    private Long totalCount;

    @JsonProperty("Analyses")
    private List<Analysis> analyses;

    public enum Mode { ON_DEMAND, AUTOMATIC }

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    @Schema(name = "AnalysisState")
    public static class Current {
        @Schema(description = "AUTOMATIC: the engine checks by itself, so hide the button")
        private Mode mode;
        @Schema(description = "Whether this user can start an analysis now")
        private boolean mayStart;
        private Long runningId;
        @Schema(description = "Every record that HCM received up to this time has been checked. Null: nothing yet")
        private Long analysedUntil;
    }
}
