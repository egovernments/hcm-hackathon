package org.egov.fieldwatch.web.models;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.fasterxml.jackson.databind.annotation.JsonNaming;
import java.time.LocalDate;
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
public class AdviceBulkResponse {
    @JsonProperty("ResponseInfo")
    private ResponseInfo responseInfo;

    @JsonProperty("TotalCount")
    private Long totalCount;

    /** Null until the advice is ready. */
    @JsonProperty("forDay")
    private LocalDate forDay;

    /** The campaign day it was made from. Null on the first campaign day. */
    @JsonProperty("fromDay")
    private LocalDate fromDay;

    /** LAST_CAMPAIGN or OTHER_AREAS. */
    @JsonProperty("comparedWith")
    private String comparedWith;

    /** For campaign managers only: why the engine had to write it without the AI. */
    @JsonProperty("problem")
    private String problem;

    /** For campaign managers only: exactly what the AI was given. */
    @JsonProperty("sent")
    private String sent;

    @JsonProperty("Advice")
    private List<Advice> advice;

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    public static class Advice {
        private long id;
        private String areaPath;
        private String title;
        private String message;
        private String step;
        /** AI or STANDARD, so nobody mistakes plain counting for AI. */
        private String source;
    }
}
