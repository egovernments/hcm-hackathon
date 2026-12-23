package org.egov.fieldwatch.web.models;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.fasterxml.jackson.databind.annotation.JsonNaming;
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
public class InsightBulkResponse {
    @JsonProperty("ResponseInfo")
    private ResponseInfo responseInfo;

    @JsonProperty("TotalCount")
    private Long totalCount;

    /** False when only standard insights are made. */
    @JsonProperty("aiOn")
    private boolean aiOn;

    @JsonProperty("mayRun")
    private boolean mayRun;

    @JsonProperty("lastRun")
    private Run lastRun;

    @JsonProperty("Insights")
    private List<Insight> insights;

    /** problem says why Claude's answer was not used. */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    public static class Run {
        private String status;
        private String source;
        private String problem;
        private Long startedAt;
        private Long finishedAt;
    }
}
