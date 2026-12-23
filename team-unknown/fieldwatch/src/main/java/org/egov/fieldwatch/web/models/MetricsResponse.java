package org.egov.fieldwatch.web.models;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.fasterxml.jackson.databind.annotation.JsonNaming;
import io.swagger.v3.oas.annotations.media.Schema;
import java.math.BigDecimal;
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
public class MetricsResponse {
    @JsonProperty("ResponseInfo")
    private ResponseInfo responseInfo;

    @JsonProperty("Metrics")
    private Metrics metrics;

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    @Schema(name = "DigitMetrics")
    public static class Metrics {
        private Long asOf;
        private Total current;
        private List<RuleRow> byRule;
        private List<AreaRow> byArea;
    }

    /** dismissalRate is dismissed / (confirmed + dismissed), or null when no flag is decided. Medians are null when too few flags have that time. */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    public static class Total {
        private long flagsRaised;
        private long open;
        private long confirmed;
        private long closed;
        private long dismissed;
        private long escalated;
        private BigDecimal dismissalRate;
        private BigDecimal medianEventToFlagMin;
        private BigDecimal medianFlagToReviewMin;
        private BigDecimal medianFlagToCloseMin;
    }

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    public static class RuleRow {
        private String ruleId;
        private String title;
        private String severity;
        private long flags;
        private long open;
        private long confirmed;
        private long closed;
        private long dismissed;
        private BigDecimal dismissalRate;
        private BigDecimal medianFlagToReviewMin;
        private BigDecimal medianFlagToCloseMin;
    }

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    public static class AreaRow {
        private String areaPath;
        private long open;
        private long confirmed;
        private long closed;
        private long dismissed;
        private long escalated;
        private BigDecimal dismissalRate;
        private long coverageGaps;
        private BigDecimal medianFlagToCloseMin;
    }
}
